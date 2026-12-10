// Registre : invitations, joueurs, sessions et jetons de hook.
// Ne reçoit et ne stocke que des empreintes SHA-256, jamais un secret en clair.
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
        CREATE TABLE IF NOT EXISTS setup_codes (hash TEXT PRIMARY KEY, player_id TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL);
      `);
    });
  }

  // une invitation « admin » donne au joueur le droit d'inviter à son tour
  createInvite(hash, label, admin = false) {
    this.sql.exec("INSERT INTO invites (hash, label, created, expires, admin) VALUES (?, ?, ?, ?, ?)",
      hash, label, now(), now() + INVITE_TTL, admin ? 1 : 0);
    return { expires: now() + INVITE_TTL };
  }

  // l'invitation est consommée dans la même opération que la création du joueur : un seul usage possible
  join(inviteHash, pseudo, pass, playerId, sessionHash) {
    const inv = this.sql.exec("SELECT * FROM invites WHERE hash = ?", inviteHash).toArray()[0];
    if (!inv || inv.used_by || inv.expires < now()) return { error: "Invite invalid, expired or already used" };
    if (this.sql.exec("SELECT 1 FROM players WHERE pseudo = ?", pseudo).toArray().length) {
      return { error: "This nickname is already taken" };
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("INSERT INTO players (id, pseudo, created, admin, pass) VALUES (?, ?, ?, ?, ?)", playerId, pseudo, now(), inv.admin, pass);
      this.sql.exec("UPDATE invites SET used_by = ? WHERE hash = ?", playerId, inviteHash);
      this.sql.exec("INSERT INTO sessions (hash, player_id, expires, last_seen) VALUES (?, ?, ?, ?)",
        sessionHash, playerId, now() + SESSION_TTL, now());
    });
    return { id: playerId, pseudo, admin: !!inv.admin };
  }

  // session glissante : prolongée au plus une fois par jour pour limiter les écritures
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

  // le mot de passe est vérifié par le Worker (calcul PBKDF2), le registre ne fait que compter les échecs
  credentials(pseudo) {
    const row = this.sql.exec("SELECT id, pseudo, pass, locked_until FROM players WHERE pseudo = ? AND disabled = 0", pseudo).toArray()[0];
    if (!row) return null;
    return { id: row.id, pseudo: row.pseudo, pass: row.pass, locked: row.locked_until > now() };
  }

  loginFailed(playerId) {
    // 5 erreurs d'affilée : compte bloqué 15 minutes
    this.sql.exec(`UPDATE players SET
      locked_until = CASE WHEN fails + 1 >= 5 THEN ? ELSE locked_until END,
      fails = CASE WHEN fails + 1 >= 5 THEN 0 ELSE fails + 1 END WHERE id = ?`, now() + 15 * 60, playerId);
  }

  loginOk(playerId, sessionHash) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("UPDATE players SET fails = 0, locked_until = 0 WHERE id = ?", playerId);
      this.sql.exec("INSERT INTO sessions (hash, player_id, expires, last_seen) VALUES (?, ?, ?, ?)",
        sessionHash, playerId, now() + SESSION_TTL, now());
    });
  }

  // nouveau mot de passe posé par l'admin : déconnecte partout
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

  // un seul jeton par joueur : en créer un nouveau révoque l'ancien
  setHookToken(playerId, hash) {
    this.sql.exec("INSERT INTO hook_tokens (hash, player_id, created) VALUES (?, ?, ?) " +
      "ON CONFLICT(player_id) DO UPDATE SET hash = excluded.hash, created = excluded.created", hash, playerId, now());
  }

  // code d'installation : 15 minutes, un seul usage, un seul en cours par joueur
  createSetupCode(playerId, hash) {
    this.sql.exec("INSERT INTO setup_codes (hash, player_id, expires) VALUES (?, ?, ?) " +
      "ON CONFLICT(player_id) DO UPDATE SET hash = excluded.hash, expires = excluded.expires", hash, playerId, now() + SETUP_TTL);
  }

  // le code est échangé contre le jeton de hook dans la même transaction : il ne sert qu'une fois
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

  // révoquer coupe tous les accès sans effacer les données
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
    return this.sql.exec("SELECT label, created, expires, used_by FROM invites ORDER BY created DESC LIMIT 50").toArray();
  }
}
