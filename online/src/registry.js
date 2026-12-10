// Registry: invites, players, sessions and hook tokens.
// Only receives and stores SHA-256 hashes, never a secret in clear.
import { DurableObject } from "cloudflare:workers";

const DAY = 86400;
export const SESSION_TTL = 30 * DAY;
const INVITE_TTL = 7 * DAY;
const SETUP_TTL = 15 * 60;
const now = () => Math.floor(Date.now() / 1000);

export class Registry extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, pseudo TEXT NOT NULL UNIQUE COLLATE NOCASE,
          created INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, admin INTEGER NOT NULL DEFAULT 0,
          pass TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, label TEXT, created INTEGER NOT NULL,
          expires INTEGER NOT NULL, used_by TEXT, admin INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, player_id TEXT NOT NULL,
          expires INTEGER NOT NULL, last_seen INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS hook_tokens (hash TEXT PRIMARY KEY, player_id TEXT NOT NULL UNIQUE, created INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS login_fails (k TEXT PRIMARY KEY, fails INTEGER NOT NULL, locked_until INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS setup_codes (hash TEXT PRIMARY KEY, player_id TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL);
      `);
      // group invites: one link, several sign-ups. Older single-use invites already used get 0 places left
      if (!this.sql.exec("SELECT 1 FROM pragma_table_info('invites') WHERE name = 'uses_left'").toArray().length) {
        this.sql.exec("ALTER TABLE invites ADD COLUMN uses_left INTEGER NOT NULL DEFAULT 1");
        this.sql.exec("UPDATE invites SET uses_left = 0 WHERE used_by IS NOT NULL");
      }
    });
  }

  // an "admin" invite lets the player invite others in turn
  createInvite(hash, label, admin = false, uses = 1) {
    this.sql.exec("INSERT INTO invites (hash, label, created, expires, admin, uses_left) VALUES (?, ?, ?, ?, ?, ?)",
      hash, label, now(), now() + INVITE_TTL, admin ? 1 : 0, uses);
    return { expires: now() + INVITE_TTL };
  }

  // a place on the invite is consumed in the same operation that creates the player
  join(inviteHash, pseudo, pass, playerId, sessionHash) {
    const inv = this.sql.exec("SELECT * FROM invites WHERE hash = ?", inviteHash).toArray()[0];
    if (!inv || inv.uses_left <= 0 || inv.expires < now()) return { error: "Invite invalid, expired or already used" };
    if (this.sql.exec("SELECT 1 FROM players WHERE pseudo = ?", pseudo).toArray().length) {
      return { error: "This nickname is already taken" };
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("INSERT INTO players (id, pseudo, created, admin, pass) VALUES (?, ?, ?, ?, ?)", playerId, pseudo, now(), inv.admin, pass);
      this.sql.exec("UPDATE invites SET used_by = ?, uses_left = uses_left - 1 WHERE hash = ?", playerId, inviteHash);
      this.sql.exec("INSERT INTO sessions (hash, player_id, expires, last_seen) VALUES (?, ?, ?, ?)",
        sessionHash, playerId, now() + SESSION_TTL, now());
    });
    return { id: playerId, pseudo, admin: !!inv.admin };
  }

  // sliding session: extended at most once a day to limit writes
  session(hash) {
    const row = this.sql.exec(`SELECT s.player_id AS id, s.expires, s.last_seen, p.pseudo, p.admin FROM sessions s
      JOIN players p ON p.id = s.player_id WHERE s.hash = ? AND p.disabled = 0`, hash).toArray()[0];
    if (!row) return null;
    if (row.expires < now()) {
      this.sql.exec("DELETE FROM sessions WHERE hash = ?", hash);
      return null;
    }
    if (now() - row.last_seen > DAY) {
      this.sql.exec("UPDATE sessions SET last_seen = ?, expires = ? WHERE hash = ?", now(), now() + SESSION_TTL, hash);
    }
    return { id: row.id, pseudo: row.pseudo, admin: !!row.admin };
  }

  rename(playerId, pseudo) {
    const taken = this.sql.exec("SELECT 1 FROM players WHERE pseudo = ? AND id != ?", pseudo, playerId).toArray().length;
    if (taken) return { error: "This nickname is already taken" };
    const old = this.sql.exec("SELECT pseudo FROM players WHERE id = ?", playerId).toArray()[0]?.pseudo;
    this.sql.exec("UPDATE players SET pseudo = ? WHERE id = ?", pseudo, playerId);
    return { old, pseudo };
  }

  // the Worker checks the password (PBKDF2), the registry only counts failures
  // the lock is per player AND per address: someone guessing from elsewhere never locks the owner out
  // a curse target must be a real, active player: getByName would create an empty one otherwise
  isPlayer(playerId) {
    return this.sql.exec("SELECT 1 FROM players WHERE id = ? AND disabled = 0", playerId).toArray().length > 0;
  }

    credentials(pseudo, ip) {
    const row = this.sql.exec("SELECT id, pseudo, pass FROM players WHERE pseudo = ? AND disabled = 0", pseudo).toArray()[0];
    if (!row) return null;
    const f = this.sql.exec("SELECT locked_until FROM login_fails WHERE k = ?", `${row.id}|${ip}`).toArray()[0];
    return { id: row.id, pseudo: row.pseudo, pass: row.pass, locked: !!f && f.locked_until > now() };
  }

  loginFailed(playerId, ip) {
    // 5 failures in a row from one address: that address is locked out of this account for 15 minutes
    this.sql.exec(`INSERT INTO login_fails (k, fails, locked_until) VALUES (?, 1, 0)
      ON CONFLICT(k) DO UPDATE SET
        locked_until = CASE WHEN fails + 1 >= 5 THEN ? ELSE locked_until END,
        fails = CASE WHEN fails + 1 >= 5 THEN 0 ELSE fails + 1 END`, `${playerId}|${ip}`, now() + 15 * 60);
    this.sql.exec("DELETE FROM login_fails WHERE locked_until < ? AND fails = 0 AND locked_until > 0", now() - DAY);
  }

  loginOk(playerId, ip, sessionHash) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM login_fails WHERE k = ?", `${playerId}|${ip}`);
      this.sql.exec("INSERT INTO sessions (hash, player_id, expires, last_seen) VALUES (?, ?, ?, ?)",
        sessionHash, playerId, now() + SESSION_TTL, now());
    });
  }

  // new password set by the admin: signs out everywhere
  setPassword(playerId, pass) {
    const row = this.sql.exec("SELECT pseudo FROM players WHERE id = ? AND disabled = 0", playerId).toArray()[0];
    if (!row) return null;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("UPDATE players SET pass = ?, fails = 0, locked_until = 0 WHERE id = ?", pass, playerId);
      this.sql.exec("DELETE FROM sessions WHERE player_id = ?", playerId);
    });
    return row.pseudo;
  }

  logout(hash) {
    this.sql.exec("DELETE FROM sessions WHERE hash = ?", hash);
  }

  // one token per player: creating a new one revokes the old one
  setHookToken(playerId, hash) {
    this.sql.exec("INSERT INTO hook_tokens (hash, player_id, created) VALUES (?, ?, ?) " +
      "ON CONFLICT(player_id) DO UPDATE SET hash = excluded.hash, created = excluded.created", hash, playerId, now());
  }

  // setup code: 15 minutes, single use, one pending per player
  createSetupCode(playerId, hash) {
    this.sql.exec("INSERT INTO setup_codes (hash, player_id, expires) VALUES (?, ?, ?) " +
      "ON CONFLICT(player_id) DO UPDATE SET hash = excluded.hash, expires = excluded.expires", hash, playerId, now() + SETUP_TTL);
  }

  // the code is swapped for the hook token in the same transaction: it only works once
  redeemSetupCode(codeHash, tokenHash) {
    const row = this.sql.exec(`SELECT c.player_id AS id, c.expires, p.pseudo FROM setup_codes c
      JOIN players p ON p.id = c.player_id WHERE c.hash = ? AND p.disabled = 0`, codeHash).toArray()[0];
    if (!row || row.expires < now()) return null;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM setup_codes WHERE hash = ?", codeHash);
      this.setHookToken(row.id, tokenHash);
    });
    return { id: row.id, pseudo: row.pseudo };
  }

  hookPlayer(hash) {
    const row = this.sql.exec(`SELECT p.id, p.pseudo FROM hook_tokens t JOIN players p ON p.id = t.player_id
      WHERE t.hash = ? AND p.disabled = 0`, hash).toArray()[0];
    return row ? { id: row.id, pseudo: row.pseudo } : null;
  }

  hasHookToken(playerId) {
    return this.sql.exec("SELECT 1 FROM hook_tokens WHERE player_id = ?", playerId).toArray().length > 0;
  }

  deletePlayer(playerId) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM sessions WHERE player_id = ?", playerId);
      this.sql.exec("DELETE FROM hook_tokens WHERE player_id = ?", playerId);
      this.sql.exec("DELETE FROM setup_codes WHERE player_id = ?", playerId);
      this.sql.exec("DELETE FROM players WHERE id = ?", playerId);
    });
  }

  // revoking cuts all access without erasing data
  revokePlayer(playerId) {
    const row = this.sql.exec("SELECT pseudo FROM players WHERE id = ?", playerId).toArray()[0];
    if (!row) return null;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("UPDATE players SET disabled = 1 WHERE id = ?", playerId);
      this.sql.exec("DELETE FROM sessions WHERE player_id = ?", playerId);
      this.sql.exec("DELETE FROM hook_tokens WHERE player_id = ?", playerId);
      this.sql.exec("DELETE FROM setup_codes WHERE player_id = ?", playerId);
    });
    return row.pseudo;
  }

  listPlayers() {
    return this.sql.exec(`SELECT p.id, p.pseudo, p.created, p.disabled, p.admin,
      (SELECT COUNT(*) FROM sessions s WHERE s.player_id = p.id) AS sessions,
      (SELECT COUNT(*) FROM hook_tokens t WHERE t.player_id = p.id) AS hook
      FROM players p ORDER BY p.created`).toArray();
  }

  listInvites() {
    return this.sql.exec("SELECT label, created, expires, used_by, uses_left FROM invites ORDER BY created DESC LIMIT 50").toArray();
  }
}
