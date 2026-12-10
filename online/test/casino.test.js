// Python tests ported to the JavaScript engine : node --test online/test
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as C from "../src/casino.js";
import { rng } from "../src/rng.js";
import { nextDraw, depositsOpen } from "../src/pot.js";

const { BetError, deps } = C;
const original = { ...deps, ...Object.fromEntries(Object.entries(rng).map(([k, v]) => [`rng_${k}`, v])) };
let w;

function fresh(over = {}) {
  w = C.defaultWallet();
  w.daily_chest = C.today();
  Object.assign(w, over);
}
const call = (fn, body) => C.handle(w, fn, body);
const fails = (fn, body) => assert.throws(() => call(fn, body), BetError);

afterEach(() => {
  for (const k of ["now", "newShoe", "pokerDeck"]) deps[k] = original[k];
  for (const k of Object.keys(rng)) rng[k] = original[`rng_${k}`];
});

// rigged shoe: player, player, dealer, dealer, then draws
function rig(...cards) {
  const deck = cards.map(c => [c, "S"]);
  deps.newShoe = () => [...Array(40 - deck.length).fill(["2", "C"]), ...[...deck].reverse()];
}

describe("randomness", () => {
  test("integers within bounds and all reached", () => {
    const seen = new Set();
    for (let i = 0; i < 2000; i++) {
      const x = rng.int(37);
      assert.ok(x >= 0 && x < 37);
      seen.add(x);
    }
    assert.equal(seen.size, 37);
  });
  test("reals in [0, 1)", () => {
    for (let i = 0; i < 1000; i++) {
      const x = rng.random();
      assert.ok(x >= 0 && x < 1);
    }
  });
  test("weighted draw respects the weights", () => {
    let a = 0;
    for (let i = 0; i < 4000; i++) if (rng.weighted(["a", "b"], [3, 1]) === "a") a++;
    assert.ok(a > 2800 && a < 3200, a);
  });
});

describe("slots", () => {
  beforeEach(() => fresh({ balance: 1000 }));
  test("bet debited and win credited", () => {
    const r = call("play/slots", { bet: 10 });
    assert.equal(r.balance, 1000 - 10 + r.payout);
  });
  test("not enough tokens", () => fails("play/slots", { bet: 5000 }));
  test("invalid bets", () => {
    for (const bad of [0, -5, 1.5, "10", null, true, 2 ** 60, NaN]) fails("play/slots", { bet: bad });
    assert.equal(w.balance, 1000);
  });
  test("free spin costs nothing", () => {
    fresh({ balance: 0, boosts: { free_spins: 1, lucky: 0, insurance: 0, claude_x2_until: 0 } });
    const r = call("play/slots", { free: true });
    assert.equal(r.free, true);
    assert.equal(r.balance, r.payout);
    assert.equal(w.boosts.free_spins, 0);
  });
  test("lucky charm doubles a real win", () => {
    fresh({ balance: 1000, boosts: { free_spins: 0, lucky: 1, insurance: 0, claude_x2_until: 0 } });
    rng.weighted = () => "star";
    const r = call("play/slots", { bet: 10 });
    assert.equal(r.payout, 10 * 30 * 2);
    assert.equal(w.boosts.lucky, 0);
  });
  test("jackpot won then reset", () => {
    fresh({ balance: 1000, jackpot: 9000 });
    rng.weighted = () => "spark";
    const r = call("play/slots", { bet: 100 });
    assert.equal(r.jackpot_won, 9002);
    assert.equal(w.jackpot, C.JACKPOT_SEED);
  });
  test("small bets feed no jackpot and win only their share of it", () => {
    fresh({ balance: 1000, jackpot: 9000 });
    rng.weighted = () => "cherry";
    for (let i = 0; i < 20; i++) call("play/slots", { bet: 1 });
    assert.equal(w.jackpot, 9000);
    rng.weighted = () => "spark";
    const r = call("play/slots", { bet: 10 });
    assert.equal(r.jackpot_won, 900);
    assert.equal(w.jackpot, 8100);
  });
  test("lucky charm is capped and ignores free spins", () => {
    fresh({ balance: 10000, boosts: { free_spins: 1, lucky: 1, insurance: 0, claude_x2_until: 0 } });
    rng.weighted = () => "star";
    const f = call("play/slots", { free: true });
    assert.equal(f.lucky, false);
    assert.equal(w.boosts.lucky, 1);
    const r = call("play/slots", { bet: 1000 });
    assert.equal(r.payout, 1000 * 30 + C.LUCKY_MAX);
  });
  test("maximum bet", () => {
    fresh({ balance: 100000 });
    assert.throws(() => call("play/slots", { bet: C.MAX_BET + 1 }), BetError);
  });
  test("shop prices above the maximum bet still work", () => {
    fresh({ balance: 100000, wagered_total: 0, ai_total: 25000 });
    call("shop/buy", { id: "theme:tapis" });
    assert.ok(w.owned.includes("theme:tapis"));
    call("shop/chest", { chest: "noir" });
    assert.equal(w.history.at(-1).bet, 6000);
  });
  test("theoretical return between 90 and 100%", () => {
    const S = { cherry: 30, lemon: 25, bell: 18, star: 12, diamond: 8, seven: 5, spark: 2 };
    const t = 100;
    let rtp = 0;
    for (const a in S) for (const b in S) for (const c in S) rtp += S[a] * S[b] * S[c] / t ** 3 * C.slotPay([a, b, c])[0];
    assert.ok(rtp > 0.9 && rtp < 1, String(rtp));
  });
});

describe("roulette", () => {
  beforeEach(() => fresh({ balance: 1000 }));
  test("payouts", () => {
    assert.deepEqual(C.rouletteWin("number", 7, 7), [true, 36]);
    assert.deepEqual(C.rouletteWin("red", null, 0), [false, 0]);
    assert.equal(C.rouletteWin("dozen", 2, 13)[0], true);
    assert.equal(C.rouletteWin("column", 1, 34)[0], true);
  });
  test("unknown bet refused without debit", () => {
    fails("play/roulette", { bets: [{ type: "triche", amount: 10 }] });
    fails("play/roulette", { bets: [{ type: "__proto__", amount: 10 }] });
    fails("play/roulette", { bets: [null] });
    assert.equal(w.balance, 1000);
  });
  test("insurance gives back half", () => {
    fresh({ balance: 1000, boosts: { free_spins: 0, lucky: 0, insurance: 1, claude_x2_until: 0 } });
    rng.int = () => 0;
    const r = call("play/roulette", { bets: [{ type: "red", amount: 100 }] });
    assert.equal(r.refund, 50);
    assert.equal(r.balance, 950);
  });
  test("straight number pays 36 times", () => {
    rng.int = () => 17;
    const r = call("play/roulette", { bets: [{ type: "number", value: 17, amount: 10 }] });
    assert.equal(r.payout, 360);
  });
  test("last twelve numbers", () => {
    for (let i = 0; i < 15; i++) call("play/roulette", { bets: [{ type: "red", amount: 1 }] });
    assert.equal(C.publicWallet(w).roulette_last.length, 12);
  });
});

describe("blackjack", () => {
  beforeEach(() => { fresh({ balance: 1000 }); rig("10", "6", "9", "8", "5", "4", "3"); });
  test("totals", () => {
    assert.equal(C.total([["A", "S"], ["K", "H"]]), 21);
    assert.equal(C.total([["A", "S"], ["A", "H"], ["9", "C"]]), 21);
    assert.equal(C.total([["10", "S"], ["6", "H"], ["9", "C"]]), 25);
  });
  test("hand survives serialization", () => {
    call("play/blackjack", { action: "deal", bet: 50 });
    w = JSON.parse(JSON.stringify(w));
    assert.equal(call("play/blackjack", { action: "stand" }).done, true);
  });
  test("no double deal", () => {
    call("play/blackjack", { action: "deal", bet: 50 });
    fails("play/blackjack", { action: "deal", bet: 50 });
  });
  test("double debits twice", () => {
    call("play/blackjack", { action: "deal", bet: 50 });
    const r = call("play/blackjack", { action: "double" });
    assert.equal(r.bet, 100);
    assert.equal(r.balance, 900 + r.payout);
  });
  test("split creates two hands and debits", () => {
    rig("8", "8", "10", "7", "3", "2");
    assert.equal(call("play/blackjack", { action: "deal", bet: 50 }).can_split, true);
    let r = call("play/blackjack", { action: "split" });
    assert.equal(r.hands.length, 2);
    assert.equal(r.balance, 900);
    r = call("play/blackjack", { action: "stand" });
    assert.equal(r.active, 1);
    r = call("play/blackjack", { action: "stand" });
    assert.deepEqual(r.hands.map(h => h.outcome), ["lose", "lose"]);
  });
  test("split aces: one card, 21 pays 1 to 1", () => {
    rig("A", "A", "10", "7", "K", "9");
    call("play/blackjack", { action: "deal", bet: 50 });
    const r = call("play/blackjack", { action: "split" });
    assert.equal(r.done, true);
    assert.equal(r.payout, 200);
  });
  test("double after split", () => {
    rig("8", "8", "10", "7", "3", "2", "10", "10");
    call("play/blackjack", { action: "deal", bet: 50 });
    call("play/blackjack", { action: "split" });
    call("play/blackjack", { action: "double" });
    const r = call("play/blackjack", { action: "double" });
    assert.equal(r.payout, 400);
    assert.equal(r.balance, 1000 - 200 + 400);
  });
  test("winning insurance", () => {
    rig("10", "7", "A", "K");
    assert.equal(call("play/blackjack", { action: "deal", bet: 100 }).can_insure, true);
    const r = call("play/blackjack", { action: "insure" });
    assert.equal(r.done, true);
    assert.equal(r.balance, 1000);
  });
  test("lost insurance, the hand goes on", () => {
    rig("10", "7", "A", "6", "4");
    call("play/blackjack", { action: "deal", bet: 100 });
    const r = call("play/blackjack", { action: "insure" });
    assert.equal(r.done, false);
    assert.equal(r.balance, 850);
  });
  test("decline then dealer blackjack", () => {
    rig("10", "7", "A", "K");
    call("play/blackjack", { action: "deal", bet: 100 });
    assert.equal(call("play/blackjack", { action: "decline" }).balance, 900);
  });
  test("no insurance without an Ace", () => {
    rig("10", "7", "9", "K");
    call("play/blackjack", { action: "deal", bet: 100 });
    fails("play/blackjack", { action: "insure" });
  });
  test("natural blackjack pays 3 to 2", () => {
    rig("A", "K", "9", "7");
    const r = call("play/blackjack", { action: "deal", bet: 100 });
    assert.equal(r.outcome, "blackjack");
    assert.equal(r.payout, 250);
  });
});

describe("mines", () => {
  beforeEach(() => { fresh({ balance: 1000 }); rng.sample = (n, k) => [0, 1, 2].slice(0, k); });
  test("multiplier", () => {
    assert.equal(C.minesMult(0, 3), 1);
    assert.ok(Math.abs(C.minesMult(1, 3) - 0.97 * 25 / 22) < 1e-9);
  });
  test("game won", () => {
    call("play/mines", { action: "start", bet: 100, mines: 3 });
    assert.equal(call("play/mines", { action: "reveal", index: 10 }).safe, true);
    const r = call("play/mines", { action: "cashout" });
    assert.equal(r.payout, Math.floor(100 * C.minesMult(1, 3)));
    assert.deepEqual(r.mines, [0, 1, 2]);
  });
  test("a mine loses", () => {
    call("play/mines", { action: "start", bet: 100, mines: 3 });
    const r = call("play/mines", { action: "reveal", index: 1 });
    assert.equal(r.safe, false);
    assert.equal(r.balance, 900);
    fails("play/mines", { action: "cashout" });
  });
  test("bounds", () => {
    for (const bad of [0, 25, "3", true]) fails("play/mines", { action: "start", bet: 100, mines: bad });
    assert.equal(w.balance, 1000);
    call("play/mines", { action: "start", bet: 100, mines: 3 });
    for (const bad of [-1, 25, "4"]) fails("play/mines", { action: "reveal", index: bad });
    call("play/mines", { action: "reveal", index: 10 });
    fails("play/mines", { action: "reveal", index: 10 });
  });
  test("all safe tiles cash out by themselves", () => {
    rng.sample = () => Array.from({ length: 24 }, (_, i) => i);
    call("play/mines", { action: "start", bet: 10, mines: 24 });
    const r = call("play/mines", { action: "reveal", index: 24 });
    assert.equal(r.done, true);
    assert.equal(r.payout, Math.floor(10 * C.minesMult(1, 24)));
  });
});

describe("crash", () => {
  let t;
  beforeEach(() => { fresh({ balance: 1000 }); t = 1000; deps.now = () => t; rng.random = () => 0.5; });
  test("crash point", () => {
    assert.equal(C.crashPoint(0.5), 1.94);
    assert.equal(C.crashPoint(0), 1);
    assert.equal(C.crashPoint(0.99), 97);
  });
  test("cash out before the crash", () => {
    assert.equal(call("play/crash", { action: "start", bet: 100 }).crash, undefined);
    t += 3;
    const r = call("play/crash", { action: "cashout" });
    assert.equal(r.payout, Math.floor(100 * C.crashMult(3)));
    assert.equal(r.crash, 1.94);
  });
  test("too late", () => {
    call("play/crash", { action: "start", bet: 100 });
    t += 30;
    assert.equal(call("play/crash", { action: "cashout" }).payout, 0);
  });
  test("auto cash out", () => {
    call("play/crash", { action: "start", bet: 100, auto: 1.5 });
    t += 30;
    const r = call("play/crash", { action: "state" });
    assert.equal(r.payout, 150);
    assert.equal(r.balance, 1050);
  });
  test("refusals", () => {
    fails("play/crash", { action: "start", bet: 100, auto: 1 });
    fails("play/crash", { action: "start", bet: 100, auto: "2" });
    call("play/crash", { action: "start", bet: 100 });
    fails("play/crash", { action: "start", bet: 100 });
  });
});

describe("poker", () => {
  beforeEach(() => fresh({ balance: 1000 }));
  const hand = s => s.split(" ").map(c => [c.slice(0, -1), c.slice(-1)]);
  test("evaluation", () => {
    const cases = {
      "AS KS QS JS 10S": "royal", "9H 8H 7H 6H 5H": "straight_flush", "QC QD QH QS 2C": "four",
      "3C 3D 3H 9S 9C": "full", "2D 8D JD 4D KD": "flush", "AC 2D 3H 4S 5C": "straight",
      "10C JD QH KS AC": "straight", "7C 7D 7H KS 2C": "three", "5C 5D 9H 9S AC": "two_pair",
      "JC JD 4H 8S 2C": "jacks", "10C 10D 4H 8S 2C": null, "2C 5D 9H JS KC": null, "QC KD AH 2S 3C": null,
    };
    for (const [s, k] of Object.entries(cases)) assert.equal(C.pokerRank(hand(s))[0], k, s);
  });
  test("hold and draw", () => {
    deps.pokerDeck = () => [...Array(20).fill(["2", "C"]), ...hand("JC JD 4H 8S 2C 7D 7H 7S").reverse()];
    assert.equal(call("play/poker", { action: "deal", bet: 10 }).balance, 990);
    const r = call("play/poker", { action: "draw", hold: [0, 1] });
    assert.equal(r.rank, "full");
    assert.equal(r.balance, 1080);
  });
  test("refusals", () => {
    fails("play/poker", { action: "draw", hold: [] });
    call("play/poker", { action: "deal", bet: 10 });
    for (const bad of [[5], [0, 0], "01", [true]]) fails("play/poker", { action: "draw", hold: bad });
  });
});

describe("house", () => {
  beforeEach(() => fresh({ balance: 50000 }));
  test("buy a boost", () => {
    assert.equal(call("shop/buy", { id: "free10" }).balance, 49400);
    assert.equal(w.boosts.free_spins, 10);
  });
  test("refusals", () => {
    fails("shop/buy", { id: "theme:tapis" });
    fails("shop/buy", { id: "theme:or" });
    fails("shop/buy", { id: "__proto__" });
    fails("shop/buy", { id: "constructor" });
    fails("shop/equip", { id: "back:noir" });
    fails("shop/chest", { chest: "noir" });
    fails("shop/chest", { chest: "toString" });
    call("shop/buy", { id: "back:noir" });
    fails("shop/buy", { id: "back:noir" });
  });
  test("free chest costs nothing", () => {
    fresh({ balance: 0, free_chests: { maison: 1, noir: 0 } });
    assert.ok(call("shop/chest", { chest: "maison" }).reward.label);
    assert.equal(w.free_chests.maison, 0);
  });
  test("chests return less than their price in tokens", () => {
    for (const c of Object.values(C.CHESTS)) {
      const tot = c.table.reduce((a, t) => a + t[0], 0);
      const tokens = c.table.filter(t => t[1] === "tokens").reduce((a, t) => a + t[0] * t[2], 0) / tot;
      assert.ok(tokens < c.price);
    }
  });
  test("mission claimed only once", () => {
    C.ensureMissions(w);
    const m = w.missions.list[0];
    m.progress = C.MISSION_POOL[m.id][1];
    call("missions/claim", { id: m.id });
    fails("missions/claim", { id: m.id });
  });
  test("daily chest only once", () => {
    fresh({ balance: 0, daily_chest: "" });
    C.publicWallet(w);
    C.publicWallet(w);
    assert.equal(w.free_chests.maison, 1);
  });
  test("mines cancelled without a tile: bet back, not counted as wagered", () => {
    fresh({ balance: 1000 });
    call("play/mines", { action: "start", bet: 100, mines: 3 });
    const r = call("play/mines", { action: "cashout" });
    assert.equal(r.cancelled, true);
    assert.equal(w.balance, 1000);
    assert.equal(w.wagered_total, 0);
  });
  test("unknown route or invalid body", () => {
    assert.equal(C.handle(w, "play/toString", {}), null);
    assert.equal(C.handle(w, "constructor", {}), null);
    assert.throws(() => C.handle(w, "play/slots", [1]), BetError);
    assert.throws(() => C.handle(w, "play/slots", null), BetError);
  });
});

describe("Claude Code earnings", () => {
  let t;
  beforeEach(() => { fresh({ balance: 0 }); t = 1_000_000; deps.now = () => t; });
  test("daily bonus only once", () => {
    C.earn(w, "Stop");
    t += 60;
    C.earn(w, "Stop");
    assert.equal(w.balance, 200 + 25 + 25);
  });
  test("tool earns 2", () => {
    w.last_daily = C.today();
    C.earn(w, "PostToolUse");
    assert.equal(w.balance, 2);
  });
  test("strict pace: one reply a minute, one tool every 30 s", () => {
    w.last_daily = C.today();
    for (let i = 0; i < 50; i++) { C.earn(w, "Stop"); C.earn(w, "PostToolUse"); t += 1; }
    assert.equal(w.balance, 25 + 2 + 2);
    t += 60;
    assert.equal(C.earn(w, "Stop"), 25);
  });
  test("rank bonus and Claude ×2", () => {
    w.last_daily = C.today();
    w.ai_total = 8000;
    C.earn(w, "Stop");
    assert.equal(w.balance, 27);
    w.boosts.claude_x2_until = t + 600;
    t += 60;
    C.earn(w, "Stop");
    assert.equal(w.balance, 27 + 54);
  });
  test("ranks follow AI points, not bets, and a new rank gives a black chest", () => {
    w.last_daily = C.today();
    w.wagered_total = 10_000_000;
    assert.equal(C.rankOf(w).name, "Visitor");
    w.ai_total = 1990;
    C.earn(w, "Stop");
    assert.equal(C.rankOf(w).name, "Regular");
    assert.equal(w.free_chests.noir, 1);
  });
  test("daily AI earnings cap, reset the next day", () => {
    w.last_daily = C.today();
    for (let i = 0; i < 100; i++) { C.earn(w, "Stop"); t += 60; }
    assert.equal(w.balance, C.AI_DAILY_CAP);
    assert.equal(C.earn(w, "Stop"), 0);
    w.ai_day = "2000-01-01";
    t += 60;
    assert.ok(C.earn(w, "Stop") > 0);
  });
  test("unknown event only earns the daily bonus", () => {
    assert.equal(C.earn(w, "Bidon"), 200);
  });
});


describe("weekly pot schedule", () => {
  test("deposits open until Friday 15:00 Paris, closed until the 16:00 draw, open again after", () => {
    const thu = Date.parse("2026-12-10T12:00:00Z");            // Thursday
    const draw = nextDraw(thu);
    assert.equal(draw, Date.parse("2026-12-11T15:00:00Z"));    // Friday 16:00 Paris (UTC+1)
    assert.ok(depositsOpen(Date.parse("2026-12-11T13:59:00Z"), draw));   // 14:59 Paris
    assert.ok(!depositsOpen(Date.parse("2026-12-11T14:00:00Z"), draw));  // 15:00 Paris
    assert.ok(!depositsOpen(Date.parse("2026-12-11T14:59:00Z"), draw));  // 15:59 Paris
    const after = Date.parse("2026-12-11T15:00:01Z");
    assert.ok(depositsOpen(after, nextDraw(after)));
  });
});

describe("Lounge and Night become the free light and dark modes", () => {
  test("Night owners are refunded once and moved back to Classic", () => {
    const w = C.normalize({ ...C.defaultWallet(), balance: 100, owned: ["theme:papier", "back:bordeaux", "theme:nuit", "theme:bordeaux"], equipped: { theme: "bordeaux", back: "bordeaux" } });
    assert.equal(w.balance, 23100);
    assert.ok(!w.owned.includes("theme:bordeaux"));
    assert.ok(!w.owned.includes("theme:nuit"));
    assert.equal(w.equipped.theme, "papier");
    assert.equal(C.normalize(w).balance, 23100);
    assert.ok(!C.publicShop?.(w)?.catalog?.some(i => i.id === "theme:nuit"));
  });
});

describe("curses and their counters", () => {
  test("casting costs the price, and needs the rank and the tokens", () => {
    fresh({ balance: 20000 });
    C.curseCast(w, "curse:jinx");
    assert.equal(w.balance, 14000);
    assert.throws(() => C.curseCast(w, "curse:pickpocket"), BetError); // rank
    fresh({ balance: 100 });
    assert.throws(() => C.curseCast(w, "curse:jinx"), BetError);
    assert.throws(() => C.curseCast(w, "free10"), BetError);
  });
  test("curses cannot be bought as a plain item", () => {
    fresh({ balance: 20000 });
    fails("shop/buy", { id: "curse:jinx" });
  });
  test("a curse always lands", () => {
    fresh({ balance: 1000 });
    assert.equal(C.curseReceive(w, "curse:jinx", "Bob").outcome, "hit");
    assert.equal(w.curses.jinx, C.JINX_WINS);
  });
  test("pickpocket takes 10%, capped", () => {
    fresh({ balance: 20000 });
    assert.equal(C.curseReceive(w, "curse:pickpocket", "Bob").stolen, 2000);
    fresh({ balance: 900000 });
    assert.equal(C.curseReceive(w, "curse:pickpocket", "Bob").stolen, C.PICKPOCKET_MAX);
    fresh({ balance: -50 });
    assert.equal(C.curseReceive(w, "curse:pickpocket", "Bob").stolen, 0);
  });
  test("the black cat halves slots wins", () => {
    fresh({ balance: 1000 });
    w.curses.jinx = 1;
    rng.weighted = () => "cherry";
    const r = call("play/slots", { bet: 10 });
    assert.equal(r.payout, 25);
    assert.equal(w.curses.jinx, 0);
  });
  test("freeze stops AI earnings for an hour", () => {
    fresh({ last_daily: C.today() });
    C.curseReceive(w, "curse:freeze", "Bob");
    assert.equal(C.earn(w, "Stop"), 0);
    deps.now = () => original.now() + 3700;
    assert.ok(C.earn(w, "Stop") > 0);
  });
  test("old wallets get the curse fields", () => {
    const old = C.defaultWallet();
    delete old.curses;
    C.normalize(old);
    assert.equal(old.curses.jinx, 0);
  });
});
