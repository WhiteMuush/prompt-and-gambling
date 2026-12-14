// One Durable Object per player: their wallet and the log of every token movement.
// Each action reads, changes and saves the wallet with no await in between:
// two tabs or two devices can never spend the same bet twice.
import { DurableObject } from "cloudflare:workers";
import * as C from "./casino.js";

const ACTIONS_PER_10S = 60;       // well above normal play, even Crash which polls 4 times a second
const EARN_PER_HOUR = 400;        // cap on AI events accepted per hour
const LEDGER_KEEP = 5000;
const BIG_WIN = 5000;             // net win from which the lobby announces it

const CLOSED = "Deposits are closed until the draw: they close Friday at 15:00 and reopen right after 16:00";

export class Player extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.hits = [];
    this.pending = null;
    this.highlights = [];
    this.publishing = null;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS state (k TEXT PRIMARY KEY, v TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL,
          kind TEXT NOT NULL, delta INTEGER NOT NULL, balance INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS earned (id TEXT PRIMARY KEY, ts INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS earned_ts ON earned (ts);
      `);
    });
  }

  get(key) {
    const row = this.sql.exec("SELECT v FROM state WHERE k = ?", key).toArray()[0];
    return row ? JSON.parse(row.v) : null;
  }

  put(key, value) {
    this.sql.exec("INSERT INTO state (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", key, JSON.stringify(value));
  }

  load() {
    return C.normalize(this.get("wallet") || C.defaultWallet());
  }

  write(w, kind, before) {
    this.put("wallet", w);
    if (w.balance !== before) {
      this.sql.exec("INSERT INTO ledger (ts, kind, delta, balance) VALUES (?, ?, ?, ?)",
        Math.floor(Date.now() / 1000), kind, w.balance - before, w.balance);
      this.sql.exec("DELETE FROM ledger WHERE id <= (SELECT MAX(id) FROM ledger) - ?", LEDGER_KEEP);
    }
  }

  save(w, kind, before) {
    this.ctx.storage.transactionSync(() => this.write(w, kind, before));
  }

  limited() {
    const t = Date.now();
    this.hits = this.hits.filter(x => t - x < 10_000);
    if (this.hits.length >= ACTIONS_PER_10S) return true;
    this.hits.push(t);
    return false;
  }

  setup(id, pseudo) {
    this.put("profile", { id, pseudo });
    this.lastSent = null;
    if (!this.get("wallet")) this.put("wallet", C.startWallet());
  }

  // season reset by the admin: everything back to the starting wallet
  reset() {
    const before = this.load().balance, w = C.startWallet();
    this.save(w, "reset", before);
    this.publish(w, null);
    return this.summary(w);
  }

  setBalance(balance) {
    const w = this.load(), before = w.balance;
    w.balance = balance;
    this.save(w, "admin", before);
    this.publish(w, null);
    return this.summary(w);
  }

  wallet(since) {
    const w = this.load();
    const missionsBefore = w.missions.date;
    const shopBefore = w.shop?.day;
    const out = C.publicWallet(w, since);
    if (w.missions.date !== missionsBefore || w.shop?.day !== shopBefore) this.save(w, "day", w.balance);
    return out;
  }

  act(route, body) {
    if (this.limited()) return { status: 429, body: { error: "Too many requests, slow down a little" } };
    const w = this.load(), before = w.balance, rankBefore = C.rankOf(w).index, raw = JSON.stringify(w);
    let result;
    try {
      result = C.handle(w, route, body);
    } catch (e) {
      if (e instanceof C.BetError) return { status: 400, body: { error: e.message } };
      throw e;
    }
    if (!result) return { status: 404, body: { error: "Unknown action" } };
    // most Crash polls change nothing: no write then (rows written are billed)
    if (JSON.stringify(w) !== raw) this.save(w, route, before);
    const net = (result.payout ?? 0) - (result.bet ?? result.total ?? 0);
    const highlight = net >= BIG_WIN ? { game: route.replace(/^play\//, ""), amount: net } : null;
    if (w.balance !== before || C.rankOf(w).index !== rankBefore) this.publish(w, highlight);
    return { status: 200, body: result };
  }

  earn(event, eventId) {
    const t = Math.floor(Date.now() / 1000);
    const expired = this.sql.exec("DELETE FROM earned WHERE ts < ? RETURNING 1", t - 3600).toArray().length;
    // COUNT(*) reads every row of the hour (billed): counted once per wake-up, then kept up to date
    this.earnedCount = this.earnedCount === undefined ? this.sql.exec("SELECT COUNT(*) AS n FROM earned").one().n : this.earnedCount - expired;
    if (this.sql.exec("SELECT 1 FROM earned WHERE id = ?", eventId).toArray().length) return { duplicate: true, ...this.summary() };
    if (this.earnedCount >= EARN_PER_HOUR) return { capped: true, ...this.summary() };
    const w = this.load(), before = w.balance, raw = JSON.stringify(w);
    const gained = C.earn(w, event);
    // agents fire far more events than the reward gaps pay for: those change nothing, so nothing is written
    if (JSON.stringify(w) === raw) return { gained, ...this.summary(w) };
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("INSERT INTO earned (id, ts) VALUES (?, ?)", eventId, t);
      this.write(w, "claude", before);
    });
    this.earnedCount++;
    if (gained) this.publish(w, null);
    return { gained, ...this.summary(w) };
  }

  // weekly pot deposit: taken from the wallet first, given back if the lobby cannot take it
  async potDeposit(amount) {
    if (!Number.isInteger(amount) || amount < C.POT_MIN || amount > C.POT_MAX) {
      return { status: 400, body: { error: `Deposit between ${C.POT_MIN} and ${C.POT_MAX.toLocaleString("en-US")}` } };
    }
    if (this.limited()) return { status: 429, body: { error: "Too many requests, slow down a little" } };
    if (!(await this.env.LOBBY.getByName("lobby").potOpen())) return { status: 400, body: { error: CLOSED } };
    const profile = this.get("profile");
    const w = this.load(), before = w.balance;
    if (amount > w.balance) return { status: 400, body: { error: "Not enough tokens" } };
    w.balance -= amount;
    C.addEvent(w, -amount, "Weekly pot deposit", "pot");
    this.save(w, "pot", before);
    try {
      const pot = await this.env.LOBBY.getByName("lobby").potAdd(profile.id, profile.pseudo, amount);
      if (pot.closed) throw new Error("closed");
      this.publish(w, null);
      return { status: 200, body: { balance: w.balance, pot } };
    } catch (e) {
      const back = this.load(), b2 = back.balance;
      back.balance += amount;
      C.addEvent(back, amount, "Weekly pot deposit refunded", "pot");
      this.save(back, "pot refund", b2);
      if (e.message === "closed") return { status: 400, body: { error: CLOSED } };
      throw e;
    }
  }

  // a curse bought here and thrown at another player; the price is taken before it flies
  async curseCast(id, targetId, consent) {
    if (this.limited()) return { status: 429, body: { error: "Too many requests, slow down a little" } };
    const me = this.get("profile");
    if (!me || targetId === me.id) return { status: 400, body: { error: "Pick another player" } };
    const w = this.load(), before = w.balance;
    let item;
    try { item = C.curseCast(w, id, consent); } catch (e) {
      if (e instanceof C.BetError) return { status: 400, body: { error: e.message } };
      throw e;
    }
    this.save(w, "curse", before);
    this.publish(w, null);
    let r;
    try {
      r = await this.env.PLAYER.getByName(targetId).curseReceive(id, me.pseudo);
    } catch (e) {
      const back = this.load(), b2 = back.balance;
      back.balance += item.price;
      C.addEvent(back, item.price, `Curse refunded, ${item.name}`, "shop");
      this.save(back, "curse refund", b2);
      this.publish(back, null);
      throw e;
    }
    if (r.stolen || r.spins) this.curseLoot(r.stolen || 0, r.target, r.spins || 0);
    return { status: 200, body: { outcome: r.outcome, stolen: r.stolen || 0, spins: r.spins || 0, balance: this.load().balance } };
  }

  curseReceive(id, from) {
    const w = this.load(), before = w.balance;
    const r = C.curseReceive(w, id, from);
    this.save(w, "cursed", before);
    this.publish(w, null);
    return { ...r, target: this.get("profile")?.pseudo || "someone" };
  }

  curseLoot(amount, from, spins = 0) {
    const w = this.load(), before = w.balance;
    w.balance += amount;
    w.boosts.free_spins += spins;
    C.addEvent(w, amount, spins ? `${spins} free spins taken from ${from}` : `Pickpocketed ${from}`, "shop");
    this.save(w, "loot", before);
    this.publish(w, null);
  }

  potWin(amount) {
    const w = this.load(), before = w.balance;
    w.balance += amount;
    w.biggest_win = Math.max(w.biggest_win, amount);
    C.addEvent(w, amount, "Weekly pot won", "pot");
    this.save(w, "pot win", before);
    this.publish(w, null);
  }

  // the board keeps a copy of the rank: sent again when the ranks change, without waiting for a bet
  async refresh() {
    const profile = this.get("profile"), w = this.load();
    if (!profile) return null;
    await this.env.LOBBY.getByName("lobby").update(profile.id,
      { pseudo: profile.pseudo, balance: w.balance, rank: C.rankOf(w).name, biggest_win: w.biggest_win }, null);
    return { pseudo: profile.pseudo, ...this.summary(w) };
  }

  summary(w = this.load()) {
    return { balance: w.balance, rank: C.rankOf(w).name };
  }

  ledger(limit = 50) {
    return this.sql.exec("SELECT ts, kind, delta, balance FROM ledger ORDER BY id DESC LIMIT ?", Math.min(limit, 500)).toArray();
  }

  // one send to the lobby at a time: during a burst, only the latest state goes out,
  // and big wins wait in a queue so none gets lost
  publish(w, highlight) {
    const profile = this.get("profile");
    if (!profile) return;
    this.pending = { id: profile.id, data: { pseudo: profile.pseudo, balance: w.balance, rank: C.rankOf(w).name, biggest_win: w.biggest_win } };
    if (highlight) this.highlights.push(highlight);
    if (!this.publishing) {
      this.publishing = this.flush().finally(() => { this.publishing = null; });
      this.ctx.waitUntil(this.publishing);
    }
  }

  async flush() {
    const lobby = this.env.LOBBY.getByName("lobby");
    while (this.pending || this.highlights.length) {
      const p = this.pending || this.lastSent, h = this.highlights.shift() || null;
      this.pending = null;
      if (!p) return;
      this.lastSent = p;
      try { await lobby.update(p.id, p.data, h); } catch (e) { console.error("lobby unreachable", e.message); }
    }
  }

  async destroy() {
    await this.ctx.storage.deleteAll();
    this.earnedCount = undefined;
  }
}
