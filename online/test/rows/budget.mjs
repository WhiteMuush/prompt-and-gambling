// Rows budget: the free tier allows 5M rows read and 100k rows written per day.
// Starts a local copy of the Worker with counted SQL and fails when a route goes over budget.
// npm run test:rows
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const PORT = 8797, BASE = `http://127.0.0.1:${PORT}`, ADMIN = "local-rows-budget-test";
const PLAYERS = 30;
const here = fileURLToPath(new URL(".", import.meta.url));
const state = mkdtempSync(join(tmpdir(), "pag-rows-"));
const dev = spawn(join(here, "../../node_modules/.bin/wrangler"), ["dev", "--port", String(PORT), "--persist-to", state],
  { cwd: here, stdio: ["ignore", "pipe", "pipe"] });

let log = [];
dev.stdout.on("data", d => { log.push(...d.toString().split("\n")); });
dev.stderr.on("data", d => { log.push(...d.toString().split("\n")); });
const wait = ms => new Promise(r => setTimeout(r, ms));

async function ready() {
  for (let i = 0; i < 120; i++) {
    if (log.some(l => l.includes("Ready on"))) return;
    await wait(500);
  }
  throw new Error("wrangler dev did not start:\n" + log.join("\n"));
}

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
const earn = token => req("/api/earn", { method: "POST", origin: null, body: { event: "PostToolUse", id: crypto.randomUUID() }, headers: { Authorization: `Bearer ${token}` } });

async function newPlayer(pseudo) {
  const inv = await admin("/admin/invites", { label: pseudo });
  const r = await req("/api/join", { method: "POST", body: { code: inv.data.url.split("#join=")[1], pseudo, password: "correct horse battery" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const cookie = r.setCookie.split(";")[0];
  const { code } = (await req("/api/setup-code", { method: "POST", body: {}, cookie })).data;
  const token = (await req("/api/setup", { method: "POST", origin: null, body: { code } })).data.token;
  return { cookie, token };
}

// average rows per call, measured on the SQL statements the calls ran
async function measure(n, fn) {
  await wait(300);
  log = [];
  for (let i = 0; i < n; i++) await fn(i);
  await wait(800);
  const rows = log.filter(l => l.startsWith("ROWS|")).map(l => l.split("|"));
  const sum = { read: 0, written: 0, top: {} };
  for (const [, cls, read, written, q] of rows) {
    sum.read += Number(read); sum.written += Number(written);
    sum.top[`${cls} ${q}`] = (sum.top[`${cls} ${q}`] || 0) + Number(read);
  }
  return { read: sum.read / n, written: sum.written / n, top: sum.top };
}

const results = [];
async function budget(name, n, fn, max) {
  const r = await measure(n, fn);
  results.push({ name, ...r, max });
  const over = r.read > max.read || r.written > max.written;
  console.log(`${over ? "FAIL" : "ok  "} ${name}: ${r.read.toFixed(1)} read (max ${max.read}), ${r.written.toFixed(1)} written (max ${max.written})`);
  if (over) {
    for (const [q, v] of Object.entries(r.top).sort((a, b) => b[1] - a[1]).slice(0, 4)) console.log(`       ${(v / n).toFixed(1).padStart(6)}  ${q}`);
  }
}

try {
  await ready();
  const ps = [];
  for (let i = 0; i < PLAYERS; i++) ps.push(await newPlayer(`Rows${i}${Math.random().toString(36).slice(2, 6)}`));
  const me = ps[0];
  // an hour of AI work already logged: the hook must not pay for it at every event
  for (let i = 0; i < 60; i++) await earn(me.token);

  await budget("wallet poll", 20, () => req("/api/wallet?since=0", { cookie: me.cookie }), { read: 4, written: 1 });
  // the events above already took the rewards: these fall inside the reward gaps
  await budget("AI event inside the reward gap", 20, () => earn(me.token), { read: 10, written: 0 });
  await req("/api/play/crash", { method: "POST", cookie: me.cookie, body: { action: "start", bet: 10, auto: null } });
  // the crash point is random: the game may end during these polls, and that one save is due
  await budget("crash state", 20, () => req("/api/play/crash", { method: "POST", cookie: me.cookie, body: { action: "state" } }), { read: 5, written: 0.15 });
  await budget(`slots spin, ${PLAYERS} players`, 10, () => req("/api/play/slots", { method: "POST", cookie: me.cookie, body: { bet: 10 } }), { read: 12, written: 5 });
  await budget("leaderboard", 10, () => req("/api/board", { cookie: me.cookie }), { read: 3, written: 0 });

  const failed = results.filter(r => r.read > r.max.read || r.written > r.max.written);
  if (failed.length) { console.error(`\n${failed.length} route(s) over budget`); process.exitCode = 1; }
} finally {
  dev.kill();
  rmSync(state, { recursive: true, force: true });
}
