// Lobby: leaderboard and big wins feed, broadcast live over WebSocket.
// Only the nickname, balance, rank and biggest win leave this place.
import { DurableObject } from "cloudflare:workers";
import { rng } from "./rng.js";
import { nextDraw, depositsOpen, CLOSE_MS } from "./pot.js";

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
        CREATE TABLE IF NOT EXISTS pot (id TEXT PRIMARY KEY, pseudo TEXT NOT NULL, amount INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      `);
    });
  }

  // the whole board is read once per wake-up (rows read are billed): a bet then only touches its own row
  // update() patches it; the rarer changes drop it and the next read loads it again
  state() {
    this.cache ??= {
      players: new Map(this.sql.exec("SELECT id, pseudo, balance, rank, biggest_win FROM scores").toArray().map(p => [p.id, p])),
      feed: this.sql.exec("SELECT pseudo, game, amount, ts FROM feed ORDER BY n DESC LIMIT ?", FEED_KEEP).toArray(),
      pot: this.sql.exec("SELECT id, pseudo, amount FROM pot").toArray(),
      drawAt: this.meta("draw_at"),
      last: this.meta("last_draw"),
    };
    return this.cache;
  }

  snapshot() {
    const s = this.state();
    return { type: "board", players: [...s.players.values()].sort((a, b) => b.balance - a.balance), feed: s.feed, pot: this.potView() };
  }

  meta(k) {
    const row = this.sql.exec("SELECT v FROM meta WHERE k = ?", k).toArray()[0];
    return row ? JSON.parse(row.v) : null;
  }

  setMeta(k, v) {
    this.sql.exec("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v));
  }

  /* ---------- Weekly pot: everyone deposits, Friday 16:00 (Paris) one depositor takes it all ---------- */
  potView() {
    const s = this.state();
    const entries = [...s.pot].sort((a, b) => b.amount - a.amount);
    const draw_at = s.drawAt || nextDraw(Date.now()) / 1000;
    return { total: entries.reduce((a, e) => a + e.amount, 0), entries, draw_at, closes_at: draw_at - CLOSE_MS / 1000, last: s.last };
  }

  async potOpen() {
    const now = Date.now();
    return depositsOpen(now, (await this.ctx.storage.getAlarm()) || nextDraw(now));
  }

  async potAdd(id, pseudo, amount) {
    if (!(await this.potOpen())) return { closed: true };
    this.sql.exec(`INSERT INTO pot (id, pseudo, amount) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET pseudo = excluded.pseudo, amount = amount + excluded.amount`, id, pseudo, amount);
    if (!(await this.ctx.storage.getAlarm())) {
      const at = nextDraw(Date.now());
      await this.ctx.storage.setAlarm(at);
      this.setMeta("draw_at", at / 1000);
    }
    this.cache = null;
    this.broadcast(this.snapshot());
    return this.potView();
  }

  async drawNow() {
    await this.alarm();
    await this.ctx.storage.deleteAlarm();
    return this.potView();
  }

  // the draw: chances proportional to what each player put in
  async alarm() {
    const entries = this.sql.exec("SELECT id, pseudo, amount FROM pot").toArray();
    if (!entries.length) return;
    const total = entries.reduce((a, e) => a + e.amount, 0);
    const winner = rng.weighted(entries, entries.map(e => e.amount));
    // pay first: if the payment fails, the alarm retries and the pot is still there
    await this.env.PLAYER.getByName(winner.id).potWin(total);
    const t = Math.floor(Date.now() / 1000);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("DELETE FROM pot");
      this.sql.exec("DELETE FROM meta WHERE k = 'draw_at'");
      this.setMeta("last_draw", { pseudo: winner.pseudo, amount: total, chance: Math.round(winner.amount * 100 / total), players: entries.length, ts: t });
      this.sql.exec("INSERT INTO feed (pseudo, game, amount, ts) VALUES (?, ?, ?, ?)", winner.pseudo, "pot", total, t);
    });
    this.cache = null;
    this.broadcast(this.snapshot());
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
    if (this.cache) {
      this.cache.players.set(id, { id, pseudo: p.pseudo, balance: p.balance, rank: p.rank, biggest_win: p.biggest_win });
      if (highlight) this.cache.feed = [{ pseudo: p.pseudo, game: highlight.game, amount: highlight.amount, ts: t }, ...this.cache.feed].slice(0, FEED_KEEP);
    }
    this.broadcast(this.snapshot());
  }

  remove(id, pseudo) {
    this.sql.exec("DELETE FROM scores WHERE id = ?", id);
    this.sql.exec("DELETE FROM feed WHERE pseudo = ?", pseudo);
    this.sql.exec("DELETE FROM pot WHERE id = ?", id);
    this.cache = null;
    this.broadcast(this.snapshot());
  }

  rename(id, oldPseudo, pseudo) {
    this.sql.exec("UPDATE scores SET pseudo = ? WHERE id = ?", pseudo, id);
    this.sql.exec("UPDATE feed SET pseudo = ? WHERE pseudo = ?", pseudo, oldPseudo);
    this.sql.exec("UPDATE pot SET pseudo = ? WHERE id = ?", pseudo, id);
    this.cache = null;
    this.broadcast(this.snapshot());
  }

  async clearFeed() {
    this.sql.exec("DELETE FROM feed");
    this.sql.exec("DELETE FROM pot");
    this.sql.exec("DELETE FROM meta");
    await this.ctx.storage.deleteAlarm();
    this.cache = null;
    this.broadcast(this.snapshot());
  }

  board() {
    return this.snapshot();
  }

  // the Worker already checked the session before forwarding the connection request
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("WebSocket expected", { status: 426 });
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
