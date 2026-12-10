// Registre : invitations, joueurs, sessions et jetons de hook.
// Ne reçoit et ne stocke que des empreintes SHA-256, jamais un secret en clair.
import { DurableObject } from "cloudflare:workers";

const DAY = 86400;
export const SESSION_TTL = 30 * DAY;
const INVITE_TTL = 7 * DAY;
const now = () => Math.floor(Date.now() / 1000);

export class Registry extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, pseudo TEXT NOT NULL UNIQUE COLLATE NOCASE,
          created INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, label TEXT, created INTEGER NOT NULL,
          expires INTEGER NOT NULL, used_by TEXT);
        CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, player_id TEXT NOT NULL,
          expires INTEGER NOT NULL, last_seen INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS hook_tokens (hash TEXT PRIMARY KEY, player_id TEXT NOT NULL UNIQUE, created INTEGER NOT NULL);
      `);
    });
  }

  createInvite(hash, label) {
    this.sql.exec("INSERT INTO invites (hash, label, created, expires) VALUES (?, ?, ?, ?)",
      hash, label, now(), now() + INVITE_TTL);
    return { expires: now() + INVITE_TTL };
  }

  // l'invitation est consommée dans la même opération que la création du joueur : un seul usage possible
  join(inviteHash, pseudo, playerId, sessionHash) {
    const inv = this.sql.exec("SELECT * FROM invites WHERE hash = ?", inviteHash).toArray()[0];
    if (!inv || inv.used_by || inv.expires < now()) return { error: "Invitation invalide, expirée ou déjà utilisée" };
    if (this.sql.exec("SELECT 1 FROM players WHERE pseudo = ?", pseudo).toArray().length) {
      return { error: "Ce pseudo est déjà pris" };
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("INSERT INTO players (id, pseudo, created) VALUES (?, ?, ?)", playerId, pseudo, now());
      this.sql.exec("UPDATE invites SET used_by = ? WHERE hash = ?", playerId, inviteHash);
      this.sql.exec("INSERT INTO sessions (hash, player_id, expires, last_seen) VALUES (?, ?, ?, ?)",
        sessionHash, playerId, now() + SESSION_TTL, now());
    });
    return { id: playerId, pseudo };
  }

  // session glissante : prolongée au plus une fois par jour pour limiter les écritures
  session(hash) {
    const row = this.sql.exec(`SELECT s.player_id AS id, s.expires, s.last_seen, p.pseudo FROM sessions s
      JOIN players p ON p.id = s.player_id WHERE s.hash = ? AND p.disabled = 0`, hash).toArray()[0];
    if (!row) return null;
    if (row.expires < now()) {
      this.sql.exec("DELETE FROM sessions WHERE hash = ?", hash);
      return null;
    }
    if (now() - row.last_seen > DAY) {
      this.sql.exec("UPDATE sessions SET last_seen = ?, expires = ? WHERE hash = ?", now(), now() + SESSION_TTL, hash);
    }
    return { id: row.id, pseudo: row.pseudo };
  }

  logout(hash) {
    this.sql.exec("DELETE FROM sessions WHERE hash = ?", hash);
  }

  // un seul jeton par joueur : en créer un nouveau révoque l'ancien
  setHookToken(playerId, hash) {
    this.sql.exec("INSERT INTO hook_tokens (hash, player_id, created) VALUES (?, ?, ?) " +
      "ON CONFLICT(player_id) DO UPDATE SET hash = excluded.hash, created = excluded.created", hash, playerId, now());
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
    });
    return row.pseudo;
  }

  listPlayers() {
    return this.sql.exec(`SELECT p.id, p.pseudo, p.created, p.disabled,
      (SELECT COUNT(*) FROM sessions s WHERE s.player_id = p.id) AS sessions,
      (SELECT COUNT(*) FROM hook_tokens t WHERE t.player_id = p.id) AS hook
      FROM players p ORDER BY p.created`).toArray();
  }

  listInvites() {
    return this.sql.exec("SELECT label, created, expires, used_by FROM invites ORDER BY created DESC LIMIT 50").toArray();
  }
}
