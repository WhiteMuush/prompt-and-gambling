// End-to-end test against "wrangler dev" : node test/e2e.mjs http://127.0.0.1:8788
// Reads ADMIN_TOKEN from .dev.vars. Never touches the deployed casino.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const BASE = process.argv[2] || "http://127.0.0.1:8788";
if (!/^http:\/\/(127\.0\.0\.1|localhost)/.test(BASE)) throw new Error("e2e seulement en local");
const ADMIN = readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/ADMIN_TOKEN=(.+)/)[1].trim();
let ok = 0;
const check = async (name, fn) => { await fn(); ok++; console.log("ok", name); };

async function req(path, { method = "GET", body, cookie, origin = BASE, headers = {} } = {}) {
  const h = { ...headers };
  if (body !== undefined) h["Content-Type"] = "application/json";
  if (cookie) h.Cookie = cookie;
  if (origin && method !== "GET") h.Origin = origin;
  const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, setCookie: res.headers.get("set-cookie") };
}

const admin = (path, body) => req(path, { method: body ? "POST" : "GET", body, origin: null, headers: { Authorization: `Bearer ${ADMIN}` } });
const code = url => url.split("#join=")[1];
const PW = "correct horse battery";
const uniq = () => Math.random().toString(36).slice(2, 8);

async function newPlayer(pseudo) {
  const inv = await admin("/admin/invites", { label: pseudo });
  const r = await req("/api/join", { method: "POST", body: { code: code(inv.data.url), pseudo, password: PW } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const cookie = r.setCookie.split(";")[0];
  // players start with no tokens: one AI reply (daily bonus included) funds the bets below
  const t = await setupToken(cookie);
  await req("/api/earn", { method: "POST", origin: null, body: { event: "PostToolUse", id: crypto.randomUUID() }, headers: { Authorization: `Bearer ${t}` } });
  return { cookie, url: inv.data.url };
}

const a = `Alice${uniq()}`, b = `Bob${uniq()}`;
let A, B, hookToken;

await check("admin refused without the right secret", async () => {
  assert.equal((await req("/admin/players", { headers: { Authorization: "Bearer faux" } })).status, 401);
  assert.equal((await req("/admin/players")).status, 401);
});

await check("join with an invite, protected cookie", async () => {
  const inv = await admin("/admin/invites", { label: "test" });
  assert.match(inv.data.url, /#join=[A-Za-z0-9_-]{43}$/);
  const r = await req("/api/join", { method: "POST", body: { code: code(inv.data.url), pseudo: a, password: PW } });
  assert.equal(r.status, 200);
  assert.match(r.setCookie, /^__Host-casino=.+; Path=\/; Secure; HttpOnly; SameSite=Strict/);
  A = { cookie: r.setCookie.split(";")[0], url: inv.data.url };
});

await check("single-use invite", async () => {
  const r = await req("/api/join", { method: "POST", body: { code: code(A.url), pseudo: `X${uniq()}`, password: PW } });
  assert.equal(r.status, 400);
});

await check("nickname taken or invalid", async () => {
  const inv = await admin("/admin/invites", { label: "x" });
  assert.equal((await req("/api/join", { method: "POST", body: { code: code(inv.data.url), pseudo: a.toUpperCase(), password: PW } })).status, 400);
  assert.equal((await req("/api/join", { method: "POST", body: { code: code(inv.data.url), pseudo: "<script>", password: PW } })).status, 400);
  // the invite stays usable after a refusal
  assert.equal((await req("/api/join", { method: "POST", body: { code: code(inv.data.url), pseudo: b, password: PW } })).status, 200);
});

await check("start with 0 tokens and 5 free spins, admin season reset", async () => {
  const inv = await admin("/admin/invites", { label: "fresh" });
  const r = await req("/api/join", { method: "POST", body: { code: code(inv.data.url), pseudo: `Fresh${uniq()}`, password: PW } });
  const cookie = r.setCookie.split(";")[0];
  let w = (await req("/api/wallet", { cookie })).data;
  assert.equal(w.balance, 0);
  assert.equal(w.boosts.free_spins, 5);
  const spin = await req("/api/play/slots", { method: "POST", body: { free: true }, cookie });
  assert.equal(spin.status, 200);
  assert.equal(spin.data.balance, spin.data.payout);
  if (spin.data.balance < 10) assert.equal((await req("/api/play/slots", { method: "POST", body: { bet: 10 }, cookie })).status, 400);
  const reset = await admin("/admin/reset", {});
  assert.equal(reset.status, 200);
  assert.ok(reset.data.every(p => p.balance === 0));
  w = (await req("/api/wallet", { cookie })).data;
  assert.equal(w.balance, 0);
  assert.equal(w.boosts.free_spins, 5);
  assert.equal(w.wagered_total, 0);
  // fund A again for the next checks
  const t = await setupToken(A.cookie);
  await req("/api/earn", { method: "POST", origin: null, body: { event: "PostToolUse", id: crypto.randomUUID() }, headers: { Authorization: `Bearer ${t}` } });
});

await check("admin sets a balance, logged in the ledger", async () => {
  const { cookie } = await newPlayer(`Bal${uniq()}`);
  const me = (await req("/api/me", { cookie })).data.pseudo;
  const id = (await admin("/admin/players")).data.find(p => p.pseudo === me).id;
  for (const balance of [-1, 1.5, "900", 1e10]) assert.equal((await admin(`/admin/players/${id}/balance`, { balance })).status, 400);
  const r = await admin(`/admin/players/${id}/balance`, { balance: 900 });
  assert.equal(r.status, 200);
  assert.equal(r.data.balance, 900);
  assert.equal((await req("/api/wallet", { cookie })).data.balance, 900);
  assert.ok((await admin(`/admin/players/${id}/ledger`)).data.some(l => l.kind === "admin" && l.balance === 900));
});

await check("group invite: several sign-ups, then closed", async () => {
  const inv = await admin("/admin/invites", { label: "team", uses: 2 });
  const join = pseudo => req("/api/join", { method: "POST", body: { code: code(inv.data.url), pseudo, password: PW } });
  assert.equal((await join(`G1${uniq()}`)).status, 200);
  assert.equal((await join(`G2${uniq()}`)).status, 200);
  assert.equal((await join(`G3${uniq()}`)).status, 400);
});

await check("change nickname, keep password and balance", async () => {
  const P = await newPlayer(`Ren${uniq()}`);
  const before = (await req("/api/wallet", { cookie: P.cookie })).data.balance;
  const nick = `Renamed${uniq()}`;
  assert.equal((await req("/api/account/rename", { method: "POST", body: { pseudo: nick }, cookie: P.cookie })).status, 200);
  assert.equal((await req("/api/me", { cookie: P.cookie })).data.pseudo, nick);
  assert.equal((await req("/api/wallet", { cookie: P.cookie })).data.balance, before);
  assert.equal((await req("/api/login", { method: "POST", body: { pseudo: nick, password: PW } })).status, 200);
  assert.equal((await req("/api/account/rename", { method: "POST", body: { pseudo: "x" }, cookie: P.cookie })).status, 400);
  assert.equal((await req("/api/account/rename", { method: "POST", body: { pseudo: a }, cookie: P.cookie })).status, 400);
  assert.equal((await req("/api/account/rename", { method: "POST", body: { pseudo: "Nope" }, cookie: P.cookie, origin: "https://pirate.example" })).status, 403);
});

await check("weekly pot: deposits, odds, draw pays the winner", async () => {
  const pa = `PotA${uniq()}`, pb = `PotB${uniq()}`;
  const P = await newPlayer(pa), Q = await newPlayer(pb);
  const dep = (who, amount) => req("/api/pot/deposit", { method: "POST", body: { amount }, cookie: who.cookie });
  assert.equal((await dep(P, 5)).status, 400);
  assert.equal((await dep(P, 999999)).status, 400);
  assert.equal((await dep(P, 1.5)).status, 400);
  const before = { P: (await req("/api/wallet", { cookie: P.cookie })).data.balance, Q: (await req("/api/wallet", { cookie: Q.cookie })).data.balance };
  const already = (await req("/api/board", { cookie: P.cookie })).data.pot.total;
  const r = await dep(P, 100);
  assert.equal(r.status, 200);
  assert.equal(r.data.balance, before.P - 100);
  assert.equal((await dep(Q, 50)).status, 200);
  assert.equal((await dep(Q, 50)).status, 200);
  const board = (await req("/api/board", { cookie: P.cookie })).data;
  assert.ok(board.pot.total >= 200);
  assert.ok(board.pot.draw_at > Date.now() / 1000);
  assert.equal((await req("/api/pot/deposit", { method: "POST", body: { amount: 50 }, cookie: P.cookie, origin: "https://pirate.example" })).status, 403);
  const total = board.pot.total;
  const drawn = await admin("/admin/pot/draw", {});
  assert.equal(drawn.status, 200);
  assert.equal(drawn.data.total, 0);
  assert.equal(drawn.data.last.amount, total);
  const after = { P: (await req("/api/wallet", { cookie: P.cookie })).data.balance, Q: (await req("/api/wallet", { cookie: Q.cookie })).data.balance };
  const gainP = after.P - (before.P - 100), gainQ = after.Q - (before.Q - 100);
  assert.equal(total, already + 200);
  if ([pa, pb].includes(drawn.data.last.pseudo)) assert.equal(drawn.data.last.pseudo === pa ? gainP : gainQ, total);
});

await check("without a session: nothing is reachable", async () => {
  for (const p of ["/api/wallet", "/api/board", "/api/ledger", "/api/account"]) assert.equal((await req(p)).status, 401, p);
  assert.equal((await req("/api/play/slots", { method: "POST", body: { bet: 10 } })).status, 401);
  assert.equal((await req("/api/wallet", { cookie: "__Host-casino=made-up" })).status, 401);
});

await check("playing updates the balance", async () => {
  const w = await req("/api/wallet", { cookie: A.cookie });
  assert.equal(w.status, 200);
  const r = await req("/api/play/slots", { method: "POST", body: { bet: 10 }, cookie: A.cookie });
  assert.equal(r.status, 200);
  assert.equal(r.data.balance, w.data.balance - 10 + r.data.payout);
});

await check("other origin refused (CSRF protection)", async () => {
  const r = await req("/api/play/slots", { method: "POST", body: { bet: 10 }, cookie: A.cookie, origin: "https://pirate.example" });
  assert.equal(r.status, 403);
  const r2 = await req("/api/play/slots", { method: "POST", body: { bet: 10 }, cookie: A.cookie, origin: null });
  assert.equal(r2.status, 403);
});

await check("invalid bodies refused", async () => {
  const raw = await fetch(BASE + "/api/play/slots", { method: "POST", headers: { Cookie: A.cookie, Origin: BASE, "Content-Type": "text/plain" }, body: "{}" });
  assert.equal(raw.status, 400);
  const big = await req("/api/play/roulette", { method: "POST", cookie: A.cookie, body: { bets: "x".repeat(20000) } });
  assert.equal(big.status, 400);
  const arr = await fetch(BASE + "/api/play/slots", { method: "POST", headers: { Cookie: A.cookie, Origin: BASE, "Content-Type": "application/json" }, body: "[1]" });
  assert.equal(arr.status, 400);
});

await check("burst bets: never a negative balance nor a double spend", async () => {
  const before = (await req("/api/wallet", { cookie: (B ??= await newPlayer(`Bob2${uniq()}`)).cookie })).data.balance;
  const bet = Math.ceil(before / 4);
  const rs = await Promise.all(Array.from({ length: 12 }, () =>
    req("/api/play/mines", { method: "POST", body: { action: "start", bet, mines: 3 }, cookie: B.cookie })));
  // one Mines game at a time: only one bet accepted
  assert.equal(rs.filter(r => r.status === 200).length, 1);
  const after = (await req("/api/wallet", { cookie: B.cookie })).data.balance;
  assert.equal(after, before - bet);
  await req("/api/play/mines", { method: "POST", body: { action: "cashout" }, cookie: B.cookie });
  const rs2 = await Promise.all(Array.from({ length: 12 }, () =>
    req("/api/play/roulette", { method: "POST", body: { bets: [{ type: "number", value: 0, amount: bet }] }, cookie: B.cookie })));
  const w = (await req("/api/wallet", { cookie: B.cookie })).data;
  assert.ok(w.balance >= 0);
  // exact accounting: each accepted bet was debited once and paid once
  const accepted = rs2.filter(r => r.status === 200).map(r => r.data);
  const paid = accepted.reduce((a, r) => a + r.payout, 0);
  assert.equal(w.balance, before - bet * accepted.length + paid);
  assert.ok(rs2.filter(r => r.status !== 200).every(r => r.data.error === "Not enough tokens"));
  const ledger = (await req("/api/ledger", { cookie: B.cookie })).data;
  assert.equal(ledger[0].balance, w.balance);
});

// what "curl .../hook.py | python3 - setup CODE" does: swap the code for a token
async function setupToken(cookie) {
  const { code: c } = (await req("/api/setup-code", { method: "POST", body: {}, cookie })).data;
  return (await req("/api/setup", { method: "POST", origin: null, body: { code: c } })).data.token;
}

await check("password: required, sign in, lockout, reset", async () => {
  const inv = await admin("/admin/invites", { label: "mdp" });
  const who = `Mdp${uniq()}`;
  assert.equal((await req("/api/join", { method: "POST", body: { code: code(inv.data.url), pseudo: who, password: "court" } })).status, 400);
  assert.equal((await req("/api/join", { method: "POST", body: { code: code(inv.data.url), pseudo: who, password: PW } })).status, 200);
  const login = (pseudo, password, origin) => req("/api/login", { method: "POST", body: { pseudo, password }, origin });
  const ok = await login(who.toLowerCase(), PW);
  assert.equal(ok.status, 200);
  assert.match(ok.setCookie, /__Host-casino=.+HttpOnly/);
  assert.equal((await req("/api/me", { cookie: ok.setCookie.split(";")[0] })).data.pseudo, who);
  assert.equal((await login(who, PW, "https://evil.example")).status, 403);
  assert.equal((await login("Personne", PW)).status, 401);
  const from = (ip, password) => req("/api/login", { method: "POST", body: { pseudo: who, password }, headers: { "CF-Connecting-IP": ip } });
  for (let i = 0; i < 5; i++) assert.equal((await from("203.0.113.9", "wrong password")).status, 401);
  assert.equal((await from("203.0.113.9", PW)).status, 429);
  // someone guessing from another address never locks the owner out
  assert.equal((await from("198.51.100.7", PW)).status, 200);
  const id = (await admin("/admin/players")).data.find(p => p.pseudo === who).id;
  const reset = await admin(`/admin/players/${id}/password`, {});
  assert.equal(reset.status, 200);
  assert.equal((await req("/api/me", { cookie: ok.setCookie.split(";")[0] })).data.id, undefined);
  assert.equal((await login(who, reset.data.password)).status, 200);
  assert.equal((await login(who, PW)).status, 401);
});

await check("setup code: single use, no cookie", async () => {
  const { code: c } = (await req("/api/setup-code", { method: "POST", body: {}, cookie: A.cookie })).data;
  assert.match(c, /^[A-Za-z0-9_-]{43}$/);
  const r = await req("/api/setup", { method: "POST", origin: null, body: { code: c } });
  assert.equal(r.status, 200);
  assert.equal(r.data.pseudo, a);
  assert.equal((await req("/api/setup", { method: "POST", origin: null, body: { code: c } })).status, 401);
  assert.equal((await req("/api/setup", { method: "POST", origin: null, body: { code: "faux" } })).status, 401);
  assert.equal((await req("/api/setup-code", { method: "POST", body: {} })).status, 401);
  // a new code replaces the old one
  const c1 = (await req("/api/setup-code", { method: "POST", body: {}, cookie: A.cookie })).data.code;
  await req("/api/setup-code", { method: "POST", body: {}, cookie: A.cookie });
  assert.equal((await req("/api/setup", { method: "POST", origin: null, body: { code: c1 } })).status, 401);
});

await check("invite from the page: organizer only", async () => {
  assert.equal((await req("/api/invite", { method: "POST", body: {}, cookie: A.cookie })).status, 403);
  const inv = await admin("/admin/invites", { label: "chef", admin: true });
  const boss = `Chef${uniq()}`;
  const j = await req("/api/join", { method: "POST", body: { code: code(inv.data.url), pseudo: boss, password: PW } });
  const ck = j.setCookie.split(";")[0];
  assert.equal((await req("/api/me", { cookie: ck })).data.admin, true);
  const r = await req("/api/invite", { method: "POST", body: {}, cookie: ck });
  assert.equal(r.status, 200);
  assert.equal((await req("/api/invite", { method: "POST", body: {}, cookie: ck, origin: "https://evil.example" })).status, 403);
  const guest = `Invite${uniq()}`;
  const g = await req("/api/join", { method: "POST", body: { code: code(r.data.url), pseudo: guest, password: PW } });
  assert.equal(g.status, 200);
  assert.equal((await req("/api/me", { cookie: g.setCookie.split(";")[0] })).data.admin, false);
});

await check("hook token: Claude Code and OpenCode earnings", async () => {
  hookToken = await setupToken(A.cookie);
  assert.match(hookToken, /^[A-Za-z0-9_-]{43}$/);
  const earn = (body, t = hookToken) => req("/api/earn", { method: "POST", body, origin: null, headers: { Authorization: `Bearer ${t}` } });
  const c = await earn({ check: true });
  assert.equal(c.data.pseudo, a);
  const id = crypto.randomUUID();
  const r1 = await earn({ event: "Stop", id });
  assert.ok(r1.data.gained >= 25);
  assert.equal((await earn({ event: "Stop", id })).data.duplicate, true);
  // strict pace on the server: a second reply within the same minute earns nothing
  assert.equal((await earn({ event: "reply", id: crypto.randomUUID() })).data.gained, 0);
  await earn({ event: "tool", id: crypto.randomUUID() });
  assert.equal((await earn({ event: "tool", id: crypto.randomUUID() })).data.gained, 0);
  assert.equal((await earn({ event: "Triche", id: crypto.randomUUID() })).status, 400);
  assert.equal((await earn({ event: "Stop", id: crypto.randomUUID() }, "faux")).status, 401);
  // a new token revokes the old one
  const t2 = await setupToken(A.cookie);
  assert.equal((await earn({ check: true })).status, 401);
  hookToken = t2;
});

await check("hook flood: only the reward gaps pay", async () => {
  const earn = () => req("/api/earn", { method: "POST", origin: null, body: { event: "PostToolUse", id: crypto.randomUUID() }, headers: { Authorization: `Bearer ${hookToken}` } });
  let gained = 0;
  for (let i = 0; i < 50; i += 10) {
    const rs = await Promise.all(Array.from({ length: 10 }, earn));
    for (const r of rs) { assert.equal(r.status, 200); gained += r.data.gained || 0; }
  }
  // one tool reward per 30 s at most, whatever the number of events
  assert.ok(gained <= 2, `gained ${gained}`);
});

await check("admin: refresh the board, every rank recomputed", async () => {
  const r = await admin("/admin/board/refresh", {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.some(p => p.pseudo === a && p.rank === "Looser"));
  const board = await admin("/admin/board");
  assert.equal(board.data.players.find(p => p.pseudo === a).rank, "Looser");
});

await check("live leaderboard over WebSocket", async () => {
  const ws = new WebSocket(BASE.replace("http", "ws") + "/api/live", { headers: { Cookie: A.cookie, Origin: BASE } });
  const msgs = [];
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = e => msgs.push(JSON.parse(e.data));
  await new Promise(r => setTimeout(r, 300));
  assert.ok(msgs[0].players.some(p => p.pseudo === a));
  assert.ok(Object.keys(msgs[0].players[0]).every(k => ["id", "pseudo", "balance", "rank", "biggest_win"].includes(k)));
  // a returned bet leaves the balance unchanged and pushes nothing: spin until it moves
  for (let i = 0; i < 10; i++) {
    const played = await req("/api/play/slots", { method: "POST", body: { bet: 10 }, cookie: A.cookie });
    assert.equal(played.status, 200);
    if (played.data.payout !== 10) break;
  }
  await new Promise(r => setTimeout(r, 500));
  assert.ok(msgs.length >= 2, "update pushed");
  ws.close();
});

await check("WebSocket refused without a session or from another site", async () => {
  for (const headers of [{ Origin: BASE }, { Cookie: A.cookie, Origin: "https://pirate.example" }]) {
    const ws = new WebSocket(BASE.replace("http", "ws") + "/api/live", { headers });
    const opened = await new Promise(res => { ws.onopen = () => res(true); ws.onerror = () => res(false); });
    assert.equal(opened, false);
  }
});

await check("security headers everywhere", async () => {
  for (const p of ["/", "/app.js", "/api/me"]) {
    const res = await fetch(BASE + p);
    assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  }
});

await check("revoked by the admin", async () => {
  const pseudo = `Carl${uniq()}`;
  const C = await newPlayer(pseudo);
  const id = (await admin("/admin/players")).data.find(p => p.pseudo === pseudo).id;
  await admin(`/admin/players/${id}/revoke`, {});
  assert.equal((await req("/api/wallet", { cookie: C.cookie })).status, 401);
  assert.ok(!(await req("/api/board", { cookie: A.cookie })).data.players.some(p => p.pseudo === pseudo));
});

await check("deleting your account erases everything", async () => {
  const D = await newPlayer(`Dora${uniq()}`);
  const me = (await req("/api/me", { cookie: D.cookie })).data;
  assert.equal((await req("/api/account/delete", { method: "POST", body: { confirm: "non" }, cookie: D.cookie })).status, 400);
  assert.equal((await req("/api/account/delete", { method: "POST", body: { confirm: me.pseudo }, cookie: D.cookie })).status, 200);
  assert.equal((await req("/api/wallet", { cookie: D.cookie })).status, 401);
  const board = (await req("/api/board", { cookie: A.cookie })).data;
  assert.ok(!board.players.some(p => p.pseudo === me.pseudo));
});

await check("sign out", async () => {
  await req("/api/logout", { method: "POST", body: {}, cookie: A.cookie });
  assert.equal((await req("/api/wallet", { cookie: A.cookie })).status, 401);
});

console.log(`\n${ok} checks passed`);
