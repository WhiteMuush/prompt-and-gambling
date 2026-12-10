// Lobby: leaderboard and big wins feed, broadcast live over WebSocket.
// Only the nickname, balance, rank and biggest win leave this place.
import { DurableObject } from "cloudflare:workers";

const FEED_KEEP = 20;

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS scores (id TEXT PRIMARY KEY, pseudo TEXT NOT NULL, balance INTEGER NOT NULL,
          rank TEXT NOT NULL, biggest_win INTEGER NOT NULL, updated INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS feed (n INTEGER PRIMARY KEY AUTOINCREMENT, pseudo TEXT NOT NULL, game TEXT NOT NULL,
          amount INTEGER NOT NULL, ts INTEGER NOT NULL);
      `);
    });
  }

  snapshot() {
    return {
      type: "board",
      players: this.sql.exec("SELECT id, pseudo, balance, rank, biggest_win FROM scores ORDER BY balance DESC").toArray(),
      feed: this.sql.exec("SELECT pseudo, game, amount, ts FROM feed ORDER BY n DESC LIMIT ?", FEED_KEEP).toArray(),
    };
  }

  broadcast(msg) {
    const raw = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(raw); } catch { /* connection already closed */ }
    }
  }

  update(id, p, highlight) {
    const t = Math.floor(Date.now() / 1000);
    this.sql.exec(`INSERT INTO scores (id, pseudo, balance, rank, biggest_win, updated) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET pseudo = excluded.pseudo, balance = excluded.balance, rank = excluded.rank,
      biggest_win = excluded.biggest_win, updated = excluded.updated`, id, p.pseudo, p.balance, p.rank, p.biggest_win, t);
    if (highlight) {
      this.sql.exec("INSERT INTO feed (pseudo, game, amount, ts) VALUES (?, ?, ?, ?)", p.pseudo, highlight.game, highlight.amount, t);
      this.sql.exec("DELETE FROM feed WHERE n <= (SELECT MAX(n) FROM feed) - ?", FEED_KEEP);
    }
    this.broadcast(this.snapshot());
  }

  remove(id, pseudo) {
    this.sql.exec("DELETE FROM scores WHERE id = ?", id);
    this.sql.exec("DELETE FROM feed WHERE pseudo = ?", pseudo);
    this.broadcast(this.snapshot());
  }

  rename(id, oldPseudo, pseudo) {
    this.sql.exec("UPDATE scores SET pseudo = ? WHERE id = ?", pseudo, id);
    this.sql.exec("UPDATE feed SET pseudo = ? WHERE pseudo = ?", pseudo, oldPseudo);
    this.broadcast(this.snapshot());
  }

  clearFeed() {
    this.sql.exec("DELETE FROM feed");
    this.broadcast(this.snapshot());
  }

  board() {
    return this.snapshot();
  }

  // the Worker already checked the session before forwarding the connection request
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket attendu", { status: 426 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify(this.snapshot()));
    return new Response(null, { status: 101, webSocket: client });
  }

  // the browser sends nothing useful: ignore everything but the keepalive ping
  webSocketMessage(ws, msg) {
    if (msg === "ping") ws.send("pong");
  }

  webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code, "bye"); } catch { /* already closed */ }
  }
}
