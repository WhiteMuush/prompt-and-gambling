// The browser demo: the online engine answers the page's /api calls, the wallet lives in localStorage
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as C from "../../online/src/casino.js";
import { createDemoApi, KEY } from "../api.js";

const memory = () => {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
};
const realNow = C.deps.now;
let storage, api, now;

beforeEach(() => {
  now = 1_800_000_000;
  C.deps.now = () => now;
  storage = memory();
  api = createDemoApi(storage);
});
afterEach(() => { C.deps.now = realNow; });

const wallet = () => api.request("GET", "wallet").body;

test("a new visitor starts with the local starting balance and five free spins", () => {
  const w = wallet();
  assert.ok(w.balance >= C.START_BALANCE);
  assert.equal(w.boosts.free_spins, C.START_FREE_SPINS);
});

test("the simulated AI pays the daily bonus, a reply and a tool on the first visit", () => {
  const rank = C.rankOf(C.defaultWallet());
  assert.equal(wallet().balance, C.START_BALANCE + rank.daily + C.REWARDS.Stop[0] + C.REWARDS.PostToolUse[0]);
});

test("the simulated AI keeps the online pace: polling again pays nothing until the gap is over", () => {
  const first = wallet().balance;
  assert.equal(wallet().balance, first);
  now += C.REWARDS.PostToolUse[2];
  assert.equal(wallet().balance, first + C.REWARDS.PostToolUse[0]);
  now += C.REWARDS.Stop[2];
  assert.equal(wallet().balance, first + 2 * C.REWARDS.PostToolUse[0] + C.REWARDS.Stop[0]);
});

test("the wallet is saved in the storage and survives a reload", () => {
  const before = wallet().balance;
  api.request("POST", "play/slots", { bet: 20 });
  const after = api.request("GET", "wallet").body.balance;
  assert.notEqual(storage.getItem(KEY), null);
  assert.equal(createDemoApi(storage).request("GET", "wallet").body.balance, after);
  assert.ok(Number.isInteger(before));
});

test("a game round answers like the server, with the balance", () => {
  wallet();
  const r = api.request("POST", "play/slots", { bet: 20 });
  assert.equal(r.status, 200);
  assert.equal(r.body.balance, wallet().balance);
  assert.equal(r.body.reels.length, 3);
});

test("a refused bet is a 400 with the engine's message", () => {
  wallet();
  const r = api.request("POST", "play/slots", { bet: 0 });
  assert.equal(r.status, 400);
  assert.equal(typeof r.body.error, "string");
});

test("unknown actions are a 404, and server-only routes are not answered", () => {
  assert.equal(api.request("POST", "play/nope", {}).status, 404);
  assert.equal(api.request("POST", "invite", {}).status, 404);
  assert.equal(api.request("GET", "me"), null);
  assert.equal(api.request("GET", "board"), null);
});

test("the shop lists the catalog and the ranks", () => {
  const shop = api.request("GET", "shop").body;
  assert.ok(shop.catalog.length > 0);
  assert.equal(shop.ranks.length, 100);
});

test("alone in the demo, a curse lands on yourself", () => {
  storage.setItem(KEY, JSON.stringify({ ...C.defaultWallet(), balance: 50_000 }));
  api = createDemoApi(storage);
  const curse = C.publicShop().catalog.find(i => i.cat === "curse" && !i.consent && !i.rank);
  assert.ok(curse, "a curse open to every rank exists");
  const before = wallet().balance;
  const r = api.request("POST", "shop/curse", { id: curse.id, target: "me" });
  assert.equal(r.status, 200);
  assert.ok(r.body.balance < before);
});

test("a curse that takes chips or spins from yourself costs only its price", () => {
  storage.setItem(KEY, JSON.stringify({ ...C.defaultWallet(), balance: 100_000, ai_total: 1e9 }));
  api = createDemoApi(storage);
  for (const curse of C.publicShop().catalog.filter(i => i.cat === "curse" && (i.id === "curse:pickpocket" || ["steal", "spins"].includes(i.effect?.t)))) {
    const w = JSON.parse(storage.getItem(KEY));
    w.balance = 100_000;
    w.boosts.free_spins = 10;
    storage.setItem(KEY, JSON.stringify(w));
    const price = C.scaledPrice(C.normalize(JSON.parse(storage.getItem(KEY))), curse.price);
    const r = api.request("POST", "shop/curse", { id: curse.id, target: "me", consent: true });
    assert.equal(r.status, 200, curse.id);
    assert.equal(r.body.balance, 100_000 - price, curse.id);
    assert.equal(r.body.stolen, 0, curse.id);
    assert.equal(JSON.parse(storage.getItem(KEY)).boosts.free_spins, 10, curse.id);
  }
});

test("a damaged saved wallet starts over instead of breaking the page", () => {
  storage.setItem(KEY, "{not json");
  assert.ok(createDemoApi(storage).request("GET", "wallet").body.balance >= C.START_BALANCE);
});

test("reset forgets the saved wallet", () => {
  api.request("POST", "play/slots", { bet: 20 });
  api.reset();
  assert.equal(storage.getItem(KEY), null);
});
