// Casino rules, ported from server.py and wallet.py.
// Every function works on an in-memory wallet `w`; storage lives elsewhere.
import { rng } from "./rng.js";
import EXTRA from "../../shared/items.json" with { type: "json" };
import LADDER from "../../shared/ranks.json" with { type: "json" };

export class BetError extends Error {}

// replaceable by the tests, like new_shoe and now in the Python version
export const deps = {
  now: () => Date.now() / 1000,
  newShoe: () => rng.shuffle(deck(6)),
  pokerDeck: () => rng.shuffle(deck(1)),
};

const RANKS_ORDER = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
function deck(n) {
  const out = [];
  for (let i = 0; i < n; i++) for (const s of "SHDC") for (const r of RANKS_ORDER) out.push([r, s]);
  return out;
}

const isInt = v => typeof v === "number" && Number.isSafeInteger(v);
const floor = Math.floor;
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

export function today(ts = deps.now()) {
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date(ts * 1000));
}

/* ================= Portefeuille ================= */

export const START_BALANCE = 1000;
export const JACKPOT_SEED = 5000;

// name, AI points threshold, bonus on AI earnings (%), daily bonus. 100 ranks in 10 tiers, from shared/ranks.json.
// Ranks follow points earned with the AI, capped per day: they cannot be farmed by replaying games.
// Hard on purpose: at the daily cap, 2 days for the first rank, about a year for the last.
export const RANKS = LADDER.ranks.map(r => [r.name, r.ai, r.claude_bonus, r.daily]);
export const TIERS = LADDER.tiers;

export const MISSION_POOL = {
  spins20: ["Spin the slots 20 times", 20, "slots_spin", 150],
  slotwin5: ["Win 5 times on the slots", 5, "slots_win", 150],
  roul10: ["Play 10 roulette spins", 10, "roulette_spin", 150],
  plein: ["Hit a straight number at roulette", 1, "roulette_straight", 400],
  bj5: ["Win 5 blackjack hands", 5, "bj_win", 200],
  bjnat: ["Get a natural blackjack", 1, "bj_natural", 250],
  wager5k: ["Bet 5,000 tokens in total", 5000, "wager", 200],
  claude30: ["Finish 30 replies with your AI", 30, "claude_stop", 200],
  chest1: ["Open a chest", 1, "chest_open", 100],
  double: ["Double down and win at blackjack", 1, "bj_double_win", 200],
  minescash: ["Cash out a win at Mines", 1, "mines_cash", 150],
  crash2: ["Cash out at ×2 or more in Crash", 1, "crash_x2", 200],
  poker: ["Make a straight or better at poker", 1, "poker_big", 300],
};

export function defaultWallet() {
  return {
    balance: START_BALANCE, earned_total: 0, wagered_total: 0, won_total: 0, biggest_win: 0,
    last_daily: "", event_seq: 0, events: [], history: [],
    owned: ["theme:papier", "back:bordeaux"],
    equipped: { theme: "papier", back: "bordeaux" },
    boosts: { free_spins: 0, lucky: 0, insurance: 0, claude_x2_until: 0 },
    curses: { jinx: 0, freeze_until: 0, cloud_until: 0 },
    effects: [],
    shop: { day: "", mult: 1 },
    free_chests: { maison: 0, noir: 0 },
    rank_best: 0, ranks_v3: true,
    jackpot: JACKPOT_SEED,
    missions: { date: "", list: [], bonus_claimed: false },
    rank_themes: true,
  };
}

// online start: no tokens, five free spins to get going
export const START_FREE_SPINS = 5;
export function startWallet() {
  const w = defaultWallet();
  w.balance = 0;
  w.boosts.free_spins = START_FREE_SPINS;
  return w;
}

export function normalize(w) {
  const legacy = !("rank_themes" in w);
  // December 2026, 100 ranks: rank_best is recomputed on the new ladder so the ranks already reached
  // pay nothing again, and unopened free Black chests are taken back, once
  if (!("ranks_v3" in w)) {
    w.rank_best = rankOf(w).index;
    if (w.free_chests) w.free_chests.noir = 0;
    w.ranks_v3 = true;
  }
  const d = defaultWallet();
  for (const k of Object.keys(d)) if (!(k in w)) w[k] = d[k];
  for (const k of ["boosts", "curses"]) for (const [kk, v] of Object.entries(d[k])) if (!(kk in w[k])) w[k][kk] = v;
  // Lounge and Night became the free light and dark modes: whoever bought them gets the price back
  for (const [id, price, name] of [["theme:nuit", 3000, "Night"], ["theme:bordeaux", 20000, "Lounge"]]) {
    if (!w.owned.includes(id)) continue;
    w.owned = w.owned.filter(i => i !== id);
    w.balance += price;
    addEvent(w, price, `${name} theme refunded: it is free now`, "shop");
  }
  if (["nuit", "bordeaux"].includes(w.equipped.theme)) w.equipped.theme = "papier";
  // themes moved from the shop to the rank ladder: whoever bought one keeps it and gets the price back, once
  if (legacy) {
    for (const [id, price] of Object.entries(BOUGHT_THEMES)) {
      if (!w.owned.includes(id)) continue;
      w.balance += price;
      addEvent(w, price, `${ITEMS[id].name} theme refunded: it comes with your rank now`, "shop");
    }
    w.rank_themes = true;
  }
  unlockThemes(w, false);
  return w;
}

// each rank reached for the first time gives a House chest, and the first rank of each tier a Black chest too
export function rankRewards(w, now) {
  for (let r = (w.rank_best || 0) + 1; r <= now; r++) {
    w.free_chests.maison = (w.free_chests.maison || 0) + 1;
    if (r % 10 === 0) w.free_chests.noir = (w.free_chests.noir || 0) + 1;
  }
  w.rank_best = Math.max(w.rank_best || 0, now);
}

// gives every theme the current rank has reached; announce = a line in the events for each new one
export function unlockThemes(w, announce = true) {
  const idx = rankOf(w).index;
  for (const it of CATALOG) {
    if (it.unlock === undefined || it.unlock > idx || w.owned.includes(it.id)) continue;
    w.owned.push(it.id);
    if (announce) addEvent(w, 0, `Theme unlocked, ${it.name}`, "rank");
  }
}

export function addEvent(w, amount, label, source = "claude") {
  w.event_seq += 1;
  w.events.push({ id: w.event_seq, amount, label, source, ts: floor(deps.now()) });
  w.events = w.events.slice(-40);
}

export function rankOf(w) {
  const xp = w.ai_total || 0;
  let idx = 0;
  RANKS.forEach((r, i) => { if (xp >= r[1]) idx = i; });
  const [name, base, claude_bonus, daily] = RANKS[idx];
  const nxt = RANKS[idx + 1] || null;
  const progress = nxt ? (xp - base) / (nxt[1] - base) : 1;
  return { index: idx, name, tier: floor(idx / 10), claude_bonus, daily, next: nxt ? nxt[0] : null, next_at: nxt ? nxt[1] : null,
    xp, progress: round(progress, 4) };
}

export function addHistory(w, game, bet, payout, detail) {
  payout += settle(w, game, bet, payout);
  w.history.push({ game, bet, payout, detail, ts: floor(deps.now()) });
  w.history = w.history.slice(-30);
  w.wagered_total += bet;
  if (bet) missionEvent(w, "wager", bet);
  w.won_total += payout;
  w.biggest_win = Math.max(w.biggest_win, payout - bet);
}

/* ---- Shop that scales to your own wealth, snapshot once a day ---- */
// a casual balance pays the base price; the richer you wake up, the dearer the shop
export function wealthTier(bal) {
  if (bal < 500) return 0.5;
  if (bal < 2000) return 0.75;
  if (bal < 120000) return 1;
  if (bal < 500000) return 1.3;
  if (bal < 2000000) return 1.6;
  return 2;
}
export function priceMult(w) {
  const day = today();
  if (!w.shop || w.shop.day !== day) w.shop = { day, mult: wealthTier(Math.max(0, w.balance)) };
  return w.shop.mult;
}
export function scaledPrice(w, price, floorMult = 0) {
  if (!price) return price;
  return Math.max(50, Math.round(price * Math.max(floorMult, priceMult(w)) / 50) * 50);
}
// a chest pays out close to its base price: the low-balance discount would make it a money printer
export const chestPrice = (w, price) => scaledPrice(w, price, 1);

// reproducible daily draw: the same missions all day
function seeded(str) {
  let h = 2166136261;
  for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function ensureMissions(w) {
  const day = today();
  if (w.missions.date === day) return;
  const r = seeded(day), ids = Object.keys(MISSION_POOL).sort();
  for (let i = ids.length - 1; i > 0; i--) {
    const j = floor(r() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  if (w.daily_chest !== day) {
    w.daily_chest = day;
    w.free_chests.maison = (w.free_chests.maison || 0) + 1;
  }
  w.missions = { date: day, bonus_claimed: false, list: ids.slice(0, 4).map(id => ({ id, progress: 0, claimed: false })) };
}

// game missions only move with real bets: tiny stakes cannot farm them
export const MISSION_MIN_BET = 25;
export function missionEvent(w, event, amount = 1, bet = MISSION_MIN_BET) {
  if (bet < MISSION_MIN_BET) return;
  ensureMissions(w);
  for (const m of w.missions.list) {
    const [, target, ev] = MISSION_POOL[m.id];
    if (ev === event && !m.claimed) m.progress = Math.min(target, m.progress + amount);
  }
}

export const POT_MIN = 10, POT_MAX = 5000;
// the minimum opening bet follows wealth: 1% of the balance, so a fortune cannot be nibbled away 1 token at a time
export const MIN_BET_PCT = 1;
// boosts are capped below their price, so no bet size makes them profitable
export const LUCKY_MAX = 600, INSURANCE_MAX = 500, JACKPOT_FULL_BET = 100;

// a curse cap wins over the minimum, otherwise a cursed rich player could not bet at all
export function minBet(w) {
  const min = Math.max(1, floor(Math.max(0, w.balance) * MIN_BET_PCT / 100));
  return w._betcap ? Math.min(min, w._betcap) : min;
}

// shop prices pass bet = false: they are not bets, so the curse cap does not apply
export function stake(w, amount, bet = true) {
  if (!isInt(amount) || amount <= 0) throw new BetError("Invalid bet");
  if (bet && w._betcap && amount > w._betcap) throw new BetError(`Bets capped at ${w._betcap} by a curse`);
  if (amount > w.balance) throw new BetError("Not enough tokens");
  w.balance -= amount;
}

// the first stake of a round; follow-ups (insurance, double, split) derive from it and skip the minimum
export function openBet(w, amount) {
  const min = minBet(w);
  if (isInt(amount) && amount > 0 && amount < min && amount <= w.balance) {
    throw new BetError(`Minimum bet is ${min.toLocaleString("en-US")} (${MIN_BET_PCT}% of your tokens)`);
  }
  stake(w, amount);
}

/* ================= Gains Claude Code ================= */

// strict pace: a reply counts at most once a minute, a tool at most once every 30 seconds,
// and a day of AI work tops out at 1,500 points. A fast agent or a script that fakes events
// earns exactly what a steady human-paced session earns, never more.
export const REWARDS = { Stop: [25, "Reply finished", 60], PostToolUse: [2, "Tool used", 30] };
export const AI_DAILY_CAP = 1500;

export function earn(w, event) {
  const rank = rankOf(w);
  const day = today();
  let gained = 0;
  if (w.last_daily !== day) {
    w.last_daily = day;
    w.balance += rank.daily;
    w.earned_total += rank.daily;
    gained += rank.daily;
    addEvent(w, rank.daily, `Daily bonus, ${rank.name}`);
  }
  if (REWARDS[event]) {
    let [amount, label, gap] = REWARDS[event];
    w.ai_last ??= {};
    if (deps.now() - (w.ai_last[event] || 0) < gap) return gained;
    w.ai_last[event] = deps.now();
    amount = floor(amount * (100 + rank.claude_bonus) / 100);
    if (w.curses.freeze_until > deps.now()) return gained;
    const aiPct = liveEffects(w).filter(e => e.t === "ai").reduce((a, e) => a + e.pct, 0);
    amount = Math.max(0, floor(amount * (100 + aiPct) / 100));
    if (!amount) return gained;
    if (w.boosts.claude_x2_until > deps.now()) {
      amount *= 2;
      label += ", doubled";
    }
    if (w.ai_day !== day) {
      w.ai_day = day;
      w.ai_today = 0;
    }
    amount = Math.min(amount, AI_DAILY_CAP - w.ai_today);
    if (amount <= 0) return gained;
    w.ai_today += amount;
    const before = rankOf(w).index;
    w.ai_total = (w.ai_total || 0) + amount;
    const now = rankOf(w).index;
    if (now > before) {
      addEvent(w, 0, `Rank ${rankOf(w).name}`, "rank");
      unlockThemes(w);
    }
    rankRewards(w, now);
    if (event === "Stop") missionEvent(w, "claude_stop");
    w.balance += amount;
    w.earned_total += amount;
    gained += amount;
    addEvent(w, amount, label);
  }
  return gained;
}

/* ================= Slots (RTP ≈ 95.7%) ================= */

const SYMBOLS = { cherry: 30, lemon: 25, bell: 18, star: 12, diamond: 8, seven: 5, spark: 2 };
const TRIPLE = { cherry: 5, lemon: 8, bell: 15, star: 30, diamond: 60, seven: 150, spark: 777 };
const NAMES = { cherry: "hearts", lemon: "clubs", bell: "spades", star: "stars", diamond: "diamonds",
  seven: "sevens", spark: "sparks" };
export const FREE_SPIN_BET = 25;

export function slotPay([a, b, c]) {
  const r = [a, b, c], count = s => r.filter(x => x === s).length;
  if (a === b && b === c) return [TRIPLE[a], `Triple ${a}`];
  if (count("spark") === 2) return [25, "Two sparks"];
  if (count("cherry") === 2) return [2, "Two hearts"];
  if (a === b) return [1, "Pair, bet returned"];
  return [0, ""];
}

export function playSlots(w, body) {
  const b = w.boosts;
  const free = !!body.free && b.free_spins > 0;
  let bet;
  if (free) {
    bet = FREE_SPIN_BET;
    b.free_spins -= 1;
  } else {
    bet = body.bet;
    openBet(w, bet);
    // 2% of every paid bet feeds the progressive jackpot
    w.jackpot += floor(bet * 2 / 100);
  }
  const names = Object.keys(SYMBOLS), weights = Object.values(SYMBOLS);
  const reels = [0, 1, 2].map(() => rng.weighted(names, weights));
  let [mult, label] = slotPay(reels);
  if (label.startsWith("Triple")) label = `Triple ${NAMES[reels[0]]}`;
  let payout = bet * mult, jackpot = 0;
  if (reels.every(r => r === "spark") && !free) {
    // the full jackpot needs a bet of 100 or more; smaller bets win their share, the rest stays
    jackpot = floor(w.jackpot * Math.min(1, bet / JACKPOT_FULL_BET));
    payout += jackpot;
    w.jackpot = w.jackpot - jackpot > JACKPOT_SEED ? w.jackpot - jackpot : JACKPOT_SEED;
    label = "JACKPOT";
  }
  if (mult > 1 && w.curses.jinx > 0) {
    w.curses.jinx -= 1;
    payout = floor(payout / 2);
    label += ", halved by the black cat";
  }
  let lucky = false;
  if (mult > 1 && b.lucky > 0 && !free) {
    b.lucky -= 1;
    payout += Math.min(payout, LUCKY_MAX);
    lucky = true;
    label += ", doubled by the lucky charm";
  }
  const cnt = s => reels.filter(x => x === s).length;
  const near = !payout && (cnt("spark") === 2 || cnt("seven") === 2);
  w.balance += payout;
  addHistory(w, "slots", free ? 0 : bet, payout, reels.join(" "));
  const stakeSize = free ? FREE_SPIN_BET : bet;
  missionEvent(w, "slots_spin", 1, stakeSize);
  if (mult > 1) missionEvent(w, "slots_win", 1, stakeSize);
  return { reels, multiplier: mult, label, payout, free, jackpot_won: jackpot, lucky, near_miss: near };
}

/* ================= European roulette ================= */

const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

export function rouletteWin(kind, value, n) {
  if (kind === "number") return [n === value, 36];
  const table = {
    red: [REDS.has(n), 2], black: [!REDS.has(n), 2],
    even: [n % 2 === 0, 2], odd: [n % 2 === 1, 2],
    low: [n <= 18, 2], high: [n >= 19, 2],
    dozen: [floor((n - 1) / 12) + 1 === value, 3],
    column: [((n - 1) % 3) + 1 === value, 3],
  };
  if (!Object.hasOwn(table, kind)) throw new BetError("Unknown bet type");
  if (n === 0) return [false, 0];
  return table[kind];
}

export function playRoulette(w, body) {
  const bets = body.bets;
  if (!Array.isArray(bets) || !bets.length || bets.length > 60) throw new BetError("No bet");
  let total = 0;
  for (const b of bets) {
    if (!b || typeof b !== "object") throw new BetError("Invalid bet");
    if (!isInt(b.amount) || b.amount <= 0) throw new BetError("Invalid bet");
    if (b.type === "number" && !(isInt(b.value) && b.value >= 0 && b.value <= 36)) throw new BetError("Invalid number");
    if ((b.type === "dozen" || b.type === "column") && ![1, 2, 3].includes(b.value)) throw new BetError("Invalid value");
    rouletteWin(b.type, b.value, 1);
    total += b.amount;
  }
  openBet(w, total);
  const n = rng.int(37);
  let payout = 0;
  for (const b of bets) {
    const [won, mult] = rouletteWin(b.type, b.value, n);
    if (won) payout += b.amount * mult;
  }
  let refund = 0;
  if (payout === 0 && w.boosts.insurance > 0) {
    w.boosts.insurance -= 1;
    refund = Math.min(floor(total / 2), INSURANCE_MAX);
  }
  w.balance += payout + refund;
  const color = n === 0 ? "green" : REDS.has(n) ? "red" : "black";
  addHistory(w, "roulette", total, payout + refund, `${n} ${color}`);
  w.roulette_last = [n, ...(w.roulette_last || [])].slice(0, 12);
  missionEvent(w, "roulette_spin", 1, total);
  const straight = bets.find(b => b.type === "number" && b.value === n);
  if (straight) missionEvent(w, "roulette_straight", 1, straight.amount);
  return { number: n, color, payout, total, refund };
}

/* ================= Blackjack (6 decks, dealer stands on 17, BJ pays 3:2) ================= */

export function total(cards) {
  let t = 0, aces = 0;
  for (const [r] of cards) {
    if (r === "A") { t += 11; aces += 1; }
    else if (["J", "Q", "K", "10"].includes(r)) t += 10;
    else t += Number(r);
  }
  while (t > 21 && aces) { t -= 10; aces -= 1; }
  return t;
}

const cardValue = r => (["10", "J", "Q", "K"].includes(r) ? 10 : r === "A" ? 11 : Number(r));

function canSplit(h) {
  const hd = h.hands;
  return hd.length === 1 && hd[0].cards.length === 2 && cardValue(hd[0].cards[0][0]) === cardValue(hd[0].cards[1][0]);
}

function bjView(h, reveal = false) {
  const d = reveal ? h.dealer : [h.dealer[0], ["?", "?"]];
  const act = h.hands[Math.min(h.active, h.hands.length - 1)];
  return {
    player: act.cards, player_total: total(act.cards),
    hands: h.hands.map(x => ({ cards: x.cards, total: total(x.cards), bet: x.bet, outcome: x.outcome ?? null })),
    active: h.active, dealer: d,
    dealer_total: reveal ? total(h.dealer) : total(h.dealer.slice(0, 1)),
    bet: h.hands.reduce((a, x) => a + x.bet, 0),
    can_double: act.cards.length === 2, can_split: canSplit(h),
    can_insure: !!h.offer, insured: h.insured || 0, done: false,
  };
}

function bjFinish(w, h, forced = null) {
  const hands = h.hands;
  if (forced === null && hands.some(x => total(x.cards) <= 21)) {
    while (total(h.dealer) < 17) h.dealer.push(h.shoe.pop());
  }
  const d = total(h.dealer);
  let payout = 0;
  for (const x of hands) {
    const p = total(x.cards);
    let outcome;
    if (forced) outcome = forced;
    else if (p > 21) outcome = "bust";
    else if (d > 21 || p > d) outcome = "win";
    else if (p === d) outcome = "push";
    else outcome = "lose";
    x.outcome = outcome;
    const pay = { blackjack: floor(x.bet * 5 / 2), win: x.bet * 2, push: x.bet }[outcome] || 0;
    payout += pay;
    addHistory(w, "blackjack", x.bet, pay, `${p} vs ${d}`);
    if (outcome === "win" || outcome === "blackjack") {
      missionEvent(w, "bj_win", 1, x.bet);
      if (x.doubled) missionEvent(w, "bj_double_win", 1, x.bet);
    }
    if (outcome === "blackjack") missionEvent(w, "bj_natural", 1, x.bet);
  }
  w.balance += payout;
  w.bj_hand = null;
  const view = bjView(h, true);
  const outcomes = hands.map(x => x.outcome);
  const overall = new Set(outcomes).size === 1 ? outcomes[0]
    : payout > view.bet ? "win" : payout === view.bet ? "push" : "lose";
  return { ...view, done: true, outcome: overall, payout };
}

function bjNext(w, h) {
  while (h.active < h.hands.length && h.hands[h.active].done) h.active += 1;
  if (h.active >= h.hands.length) return bjFinish(w, h);
  return bjView(h);
}

export function playBlackjack(w, body) {
  const action = body.action;
  let h = w.bj_hand || null;
  if (action === "state") return h ? bjView(h) : { idle: true };
  if (action === "deal") {
    if (h) throw new BetError("A hand is already in play");
    openBet(w, body.bet);
    const shoe = deps.newShoe().slice(0, 40);
    const player = [shoe.pop(), shoe.pop()];
    h = { shoe, hands: [{ cards: player, bet: body.bet, doubled: false, done: false }], active: 0,
      dealer: [shoe.pop(), shoe.pop()] };
    w.bj_hand = h;
    const pbj = total(player) === 21, dbj = total(h.dealer) === 21;
    if (h.dealer[0][0] === "A" && !pbj) {
      // Ace showing: the dealer offers insurance before checking the hole card
      h.offer = true;
      return bjView(h);
    }
    if (pbj || dbj) return bjFinish(w, h, pbj && dbj ? "push" : pbj ? "blackjack" : "lose");
    return bjView(h);
  }
  if (!h) throw new BetError("No hand in play");
  if ((action === "insure" || action === "decline") && !h.offer) throw new BetError("No insurance offered");
  if (h.offer) {
    if (action === "insure") {
      const ins = floor(h.hands[0].bet / 2);
      stake(w, ins);
      h.insured = ins;
    }
    h.offer = false;
    if (total(h.dealer) === 21) {
      // insurance pays 2 to 1: insurance bet returned plus twice its value
      w.balance += (h.insured || 0) * 3;
      return bjFinish(w, h, "lose");
    }
    if (action === "insure" || action === "decline") return bjView(h);
  }
  const hand = h.hands[h.active];
  if (action === "hit") {
    hand.cards.push(h.shoe.pop());
    if (total(hand.cards) >= 21) hand.done = true;
    return bjNext(w, h);
  }
  if (action === "stand") {
    hand.done = true;
    return bjNext(w, h);
  }
  if (action === "double") {
    if (hand.cards.length !== 2) throw new BetError("Double only on two cards");
    stake(w, hand.bet);
    hand.bet *= 2;
    hand.doubled = true;
    hand.cards.push(h.shoe.pop());
    hand.done = true;
    return bjNext(w, h);
  }
  if (action === "split") {
    if (!canSplit(h)) throw new BetError("Split only a pair");
    stake(w, hand.bet);
    const [a, b] = hand.cards, aces = a[0] === "A";
    h.hands = [a, b].map(c => ({ cards: [c, h.shoe.pop()], bet: hand.bet, doubled: false, done: aces }));
    return bjNext(w, h);
  }
  throw new BetError("Unknown action");
}

/* ================= Mines (5×5, avantage 3 %) ================= */

const MINES_CELLS = 25, MINES_EDGE = 0.97;

export function minesMult(safe, mines) {
  let m = 1;
  for (let i = 0; i < safe; i++) m *= (MINES_CELLS - i) / (MINES_CELLS - mines - i);
  return safe ? MINES_EDGE * m : 1;
}

function minesView(g, extra = {}) {
  const k = g.revealed.length, n = g.mines.length;
  return { bet: g.bet, mines_count: n, revealed: g.revealed, multiplier: round(minesMult(k, n), 4),
    next_multiplier: k + 1 <= MINES_CELLS - n ? round(minesMult(k + 1, n), 4) : null,
    cashout: floor(g.bet * minesMult(k, n)), done: false, ...extra };
}

function minesEnd(w, g, payout, extra = {}) {
  w.balance += payout;
  addHistory(w, "mines", g.bet, payout, `${g.revealed.length} tiles, ${g.mines.length} mines`);
  if (payout > g.bet) missionEvent(w, "mines_cash", 1, g.bet);
  w.mines_game = null;
  return minesView(g, { done: true, payout, mines: g.mines, ...extra });
}

export function playMines(w, body) {
  const action = body.action, g = w.mines_game || null;
  if (action === "state") return g ? minesView(g) : { idle: true };
  if (action === "start") {
    if (g) throw new BetError("A game is already in play");
    const n = body.mines;
    if (!isInt(n) || n < 1 || n > 24) throw new BetError("Between 1 and 24 mines");
    openBet(w, body.bet);
    const ng = { bet: body.bet, mines: rng.sample(MINES_CELLS, n).sort((a, b) => a - b), revealed: [] };
    w.mines_game = ng;
    return minesView(ng);
  }
  if (!g) throw new BetError("No game in play");
  const mult = () => floor(g.bet * minesMult(g.revealed.length, g.mines.length));
  if (action === "reveal") {
    const i = body.index;
    if (!isInt(i) || i < 0 || i >= MINES_CELLS) throw new BetError("Invalid tile");
    if (g.revealed.includes(i)) throw new BetError("Tile already revealed");
    if (g.mines.includes(i)) return minesEnd(w, g, 0, { safe: false, hit: i });
    g.revealed.push(i);
    if (g.revealed.length === MINES_CELLS - g.mines.length) return minesEnd(w, g, mult(), { safe: true });
    return minesView(g, { safe: true });
  }
  if (action === "cashout") {
    // no tile revealed: the game is cancelled and the bet returned, it does not count as wagered
    if (!g.revealed.length) {
      w.balance += g.bet;
      w.mines_game = null;
      return minesView(g, { done: true, payout: g.bet, mines: g.mines, cancelled: true });
    }
    return minesEnd(w, g, mult());
  }
  throw new BetError("Unknown action");
}

/* ================= Crash (avantage 3 %) ================= */

export const CRASH_SPEED = 0.12;

export const crashPoint = u => Math.max(1, floor(Number((0.97 / (1 - u) * 100).toFixed(6))) / 100);
export const crashMult = t => floor(Math.exp(CRASH_SPEED * Math.max(0, t)) * 100) / 100;

function crashEnd(w, g, payout, cashedAt = null) {
  w.balance += payout;
  addHistory(w, "crash", g.bet, payout, `crash ×${g.crash}`);
  if (cashedAt && cashedAt >= 2) missionEvent(w, "crash_x2", 1, g.bet);
  w.crash_game = null;
  w.crash_last = [g.crash, ...(w.crash_last || [])].slice(0, 12);
  return { done: true, bet: g.bet, payout, crash: g.crash, cashed_at: cashedAt };
}

function crashResolve(w, g) {
  const m = crashMult(deps.now() - g.t0);
  if (g.auto && g.auto <= g.crash && m >= g.auto) return crashEnd(w, g, floor(g.bet * g.auto), g.auto);
  if (m >= g.crash) return crashEnd(w, g, 0);
  return null;
}

export function playCrash(w, body) {
  const action = body.action, g = w.crash_game || null;
  if (action === "start") {
    if (g) throw new BetError("A game is already in play");
    const auto = body.auto ?? null;
    if (auto !== null && (typeof auto !== "number" || !Number.isFinite(auto) || auto < 1.01 || auto > 1000)) {
      throw new BetError("Auto cash out between ×1.01 and ×1000");
    }
    openBet(w, body.bet);
    w.crash_game = { bet: body.bet, crash: crashPoint(rng.random()), t0: deps.now(), auto };
    return { done: false, bet: body.bet, elapsed: 0, multiplier: 1, auto };
  }
  if (!g) {
    if (action === "state") return { idle: true };
    throw new BetError("No game in play");
  }
  const ended = crashResolve(w, g);
  if (ended) return ended;
  const elapsed = deps.now() - g.t0;
  if (action === "state") return { done: false, bet: g.bet, elapsed: round(elapsed, 3), multiplier: crashMult(elapsed), auto: g.auto };
  if (action === "cashout") {
    const m = crashMult(elapsed);
    return crashEnd(w, g, floor(g.bet * m), m);
  }
  throw new BetError("Unknown action");
}

/* ================= Video poker, Jacks or Better 9/6 ================= */

export const POKER_PAY = { royal: 800, straight_flush: 50, four: 25, full: 9, flush: 6, straight: 4, three: 3, two_pair: 2, jacks: 1 };
const POKER_NAMES = { royal: "Royal flush", straight_flush: "Straight flush", four: "Four of a kind", full: "Full house",
  flush: "Flush", straight: "Straight", three: "Three of a kind", two_pair: "Two pair", jacks: "Jacks or better" };
const POKER_VALUES = { J: 11, Q: 12, K: 13, A: 14 };

export function pokerRank(cards) {
  const vals = cards.map(([r]) => POKER_VALUES[r] || Number(r)).sort((a, b) => a - b);
  const uniq = [...new Set(vals)];
  const counts = uniq.map(v => [vals.filter(x => x === v).length, v]).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const shape = counts.map(c => c[0]).join("");
  const flush = new Set(cards.map(c => c[1])).size === 1;
  const straight = uniq.length === 5 && (vals[4] - vals[0] === 4 || vals.join() === "2,3,4,5,14");
  let key = null;
  if (straight && flush) key = vals[0] === 10 ? "royal" : "straight_flush";
  else if (shape === "41") key = "four";
  else if (shape === "32") key = "full";
  else if (flush) key = "flush";
  else if (straight) key = "straight";
  else if (shape === "311") key = "three";
  else if (shape === "221") key = "two_pair";
  else if (shape === "2111" && counts[0][1] >= 11) key = "jacks";
  return [key, POKER_NAMES[key] || ""];
}

function pokerView(g, extra = {}) {
  const [key, name] = pokerRank(g.cards);
  return { cards: g.cards, bet: g.bet, rank: key, rank_name: name, done: false, ...extra };
}

export function playPoker(w, body) {
  const action = body.action, g = w.poker_game || null;
  if (action === "state") return g ? pokerView(g) : { idle: true };
  if (action === "deal") {
    if (g) throw new BetError("A hand is already in play");
    openBet(w, body.bet);
    const d = deps.pokerDeck();
    const ng = { bet: body.bet, cards: [d.pop(), d.pop(), d.pop(), d.pop(), d.pop()], deck: d.slice(-5) };
    w.poker_game = ng;
    return pokerView(ng);
  }
  if (!g) throw new BetError("No hand in play");
  if (action === "draw") {
    const hold = body.hold;
    if (!Array.isArray(hold) || new Set(hold).size !== hold.length || hold.some(i => !isInt(i) || i < 0 || i >= 5)) {
      throw new BetError("Invalid held cards");
    }
    g.cards = g.cards.map((c, i) => (hold.includes(i) ? c : g.deck.pop()));
    const [key, name] = pokerRank(g.cards);
    const payout = g.bet * (POKER_PAY[key] || 0);
    w.balance += payout;
    addHistory(w, "poker", g.bet, payout, name || "nothing");
    if (["full", "four", "straight_flush", "royal", "flush", "straight"].includes(key)) missionEvent(w, "poker_big", 1, g.bet);
    w.poker_game = null;
    return pokerView(g, { done: true, payout });
  }
  throw new BetError("Unknown action");
}

export const GAMES = { slots: playSlots, roulette: playRoulette, blackjack: playBlackjack, mines: playMines,
  crash: playCrash, poker: playPoker };

/* ================= La Maison ================= */

// one theme per tier, free at its rank, never sold
export const RANK_THEMES = [
  ["minuit", "Midnight", 5, ""], ["cuivre", "Copper", 10, "Bronze tier."], ["tapis", "Felt", 20, "The green of the private tables."],
  ["velours", "Velvet", 30, ""], ["platine", "Platinum", 40, "Cold metal, sharp light."], ["rubis", "Ruby", 50, "Blood red, slowly glowing."],
  ["saphir", "Sapphire", 60, "The deep sea, waves of light."], ["emeraude", "Emerald", 70, "A living green aura."],
  ["diamant", "Diamond", 80, "Ice and sparkles."], ["mythe", "Mythic", 90, "A sky full of moving stars."],
  ["legende", "The House", 99, "For the one who became the casino."],
].map(([id, name, unlock, desc]) => ({ id: `theme:${id}`, cat: "theme", name, desc, price: null, rank: 0, unlock }));

export const CATALOG = [
  { id: "free10", cat: "boost", name: "Ten free spins", desc: "Ten 25-token spins on the slots, on the house.", price: 600, rank: 0 },
  { id: "lucky", cat: "boost", name: "Lucky charm", desc: "Your next paid slots win is doubled, up to +600.", price: 900, rank: 0 },
  { id: "insurance", cat: "boost", name: "Insurance", desc: "Your next lost roulette spin gives back half the bet, up to 500.", price: 700, rank: 0 },
  { id: "claude2", cat: "boost", name: "Claude ×2", desc: "Your AI earnings double for one hour.", price: 1500, rank: 1 },
  { id: "free50", cat: "boost", name: "Fifty free spins", desc: "Fifty 25-token spins on the slots.", price: 2800, rank: 1 },
  { id: "curse:jinx", cat: "curse", name: "Black cat", desc: "Their next 5 slots wins are halved.", price: 6000, rank: 0, online: true },
  { id: "curse:cloud", cat: "curse", name: "Rain cloud", desc: "Rain over their screen for an hour.", price: 5000, rank: 0, online: true },
  { id: "curse:freeze", cat: "curse", name: "Freeze", desc: "Their AI earns nothing for an hour.", price: 1000000, rank: 1, online: true, consent: true },
  { id: "curse:pickpocket", cat: "curse", name: "Pickpocket", desc: "Steal 10% of their tokens, up to 5,000.", price: 15000, rank: 2, online: true },
  { id: "theme:papier", cat: "theme", name: "Classic", desc: "Light or dark, your choice.", price: 0, rank: 0 },
  ...RANK_THEMES,
  { id: "theme:or", cat: "theme", name: "Gold", desc: "Only in chests.", price: null, rank: 0 },
  { id: "back:bordeaux", cat: "back", name: "House", desc: "Follows the theme.", price: 0, rank: 0 },
  { id: "back:noir", cat: "back", name: "Black", desc: "Sober, almost threatening.", price: 1500, rank: 0 },
  { id: "back:rayures", cat: "back", name: "Stripes", desc: "Red dealer stripes.", price: 2500, rank: 0 },
  { id: "back:damier", cat: "back", name: "Checkers", desc: "", price: 3000, rank: 0 },
  { id: "back:neon", cat: "back", name: "Neon", desc: "", price: 6000, rank: 1 },
  { id: "back:etoile", cat: "back", name: "Spark", desc: "The jackpot spark on the back of every card.", price: 5000, rank: 2 },
  { id: "back:or", cat: "back", name: "Gold", desc: "Not in the shop. Only in chests.", price: null, rank: 0 },
];
CATALOG.push(...EXTRA.boosts.map(i => ({ ...i, cat: "boost" })), ...EXTRA.curses.map(i => ({ ...i, cat: "curse", online: true })));
const ITEMS = Object.fromEntries(CATALOG.map(i => [i.id, i]));
const EXCLUSIVES = ["theme:or", "back:or"];
// what the four shop themes cost before they moved to the ladder
const BOUGHT_THEMES = { "theme:minuit": 5000, "theme:tapis": 8000, "theme:cuivre": 12000, "theme:velours": 25000 };

export const CHESTS = {
  maison: { name: "House chest", price: 1200, rank: 0, table: [
    [30, "tokens", 400, "common"], [24, "tokens", 1000, "common"], [10, "tokens", 2500, "rare"],
    [16, "free10", 1, "rare"], [10, "lucky", 1, "rare"], [6, "insurance", 1, "common"],
    [3, "cosmetic", 1, "epic"], [1, "exclusive", 1, "legendary"]] },
  noir: { name: "Black chest", price: 6000, rank: 2, table: [
    [30, "tokens", 2000, "common"], [25, "tokens", 5000, "rare"], [8, "tokens", 15000, "epic"],
    [12, "claude2", 1, "rare"], [10, "free10", 3, "rare"], [10, "cosmetic", 1, "epic"],
    [5, "exclusive", 1, "legendary"]] },
};

const fmt = n => n.toLocaleString("en-US");

function rewardLabel(kind, value, item = null) {
  if (kind === "tokens") return `${fmt(value)} tokens`;
  if (kind === "exclusive" && !item) return "Gold exclusive";
  if (kind === "cosmetic" && !item) return "Collectible";
  if ((kind === "cosmetic" || kind === "exclusive") && item) return `${item.cat === "theme" ? "Theme" : "Card back"} ${item.name}`;
  const names = { free10: "Ten free spins", lucky: "Lucky charm", insurance: "Insurance", claude2: "Claude ×2",
    free50: "Fifty free spins" };
  return names[kind] + (value > 1 ? ` ×${value}` : "");
}

function grant(w, kind, value) {
  const b = w.boosts;
  if (kind === "tokens") w.balance += value;
  else if (kind === "free10") b.free_spins += 10 * value;
  else if (kind === "free50") b.free_spins += 50 * value;
  else if (kind === "lucky") b.lucky += value;
  else if (kind === "insurance") b.insurance += value;
  else if (kind === "claude2") b.claude_x2_until = Math.max(b.claude_x2_until, deps.now()) + 3600 * value;
  else if (Object.hasOwn(ITEMS, kind) && ITEMS[kind].effect) {
    const e = ITEMS[kind].effect;
    if (e.t === "spins") b.free_spins += e.n * value;
    else if (e.t === "grant") grant(w, e.kind, e.n * value);
    else for (let i = 0; i < value; i++) addEffect(w, ITEMS[kind]);
  }
}

function shopBuy(w, body) {
  const item = ITEMS[body.id];
  if (!item || item.price === null || !Object.hasOwn(ITEMS, body.id) || item.cat === "curse") throw new BetError("Item not found");
  if (rankOf(w).index < item.rank) throw new BetError(`Rank ${RANKS[item.rank][0]} required`);
  if (item.cat !== "boost" && w.owned.includes(item.id)) throw new BetError("Already in your collection");
  const price = scaledPrice(w, item.price);
  if (price > 0) stake(w, price, false);
  if (item.cat === "boost") grant(w, item.id, 1);
  else {
    w.owned.push(item.id);
    w.equipped[item.cat] = item.id.split(":")[1];
  }
  addEvent(w, -price, `Purchase, ${item.name}`, "shop");
  return { ok: true, item: item.id };
}

/* ---- Effects from shared/items.json: boosts you buy, curses others cast on you ---- */
const IN_PLAY = { blackjack: "bj_hand", mines: "mines_game", crash: "crash_game", poker: "poker_game" };
const GAME_LABEL = { slots: "The slots", roulette: "Roulette", blackjack: "Blackjack", poker: "Poker", mines: "Mines", crash: "Crash" };

export function liveEffects(w) {
  const t = deps.now();
  w.effects = (w.effects || []).filter(e => (e.n === undefined || e.n > 0) && (!e.until || e.until > t));
  return w.effects;
}

// uses stack (two Clovers = six wins), durations extend (two Fogs = two hours)
function addEffect(w, item, by = null) {
  const e = item.effect, now = deps.now();
  if (e.secs) {
    const same = liveEffects(w).find(x => x.id === item.id);
    if (same) { same.until = Math.max(same.until, now) + e.secs; return; }
  }
  const x = { id: item.id, t: e.t };
  for (const k of ["g", "pct", "cap", "n", "max", "fx"]) if (e[k] !== undefined) x[k] = e[k];
  if (e.secs) x.until = now + e.secs;
  if (by) x.by = by;
  w.effects.push(x);
}

// called once per finished round: boosts add to a win or soften a loss, curses shave a win
function settle(w, game, bet, payout) {
  const fx = liveEffects(w).filter(e => (e.g === "*" || e.g === game) && e.n > 0);
  let delta = 0;
  const used = [];
  if (payout > bet) {
    const profit = payout - bet;
    for (const e of fx.filter(e => e.t === "win" || e.t === "cut")) {
      delta += e.t === "win" ? Math.min(e.cap, floor(profit * e.pct / 100)) : -floor(profit * e.pct / 100);
      e.n -= 1; used.push(ITEMS[e.id].name);
    }
    delta = Math.max(delta, -profit);
  } else if (payout < bet) {
    for (const e of fx.filter(e => e.t === "refund")) {
      delta += Math.min(e.cap, floor((bet - payout) * e.pct / 100));
      e.n -= 1; used.push(ITEMS[e.id].name);
    }
    delta = Math.min(delta, bet - payout);
  }
  if (!used.length) return 0;
  w.balance += delta;
  w._fx = { delta: (w._fx?.delta || 0) + delta, used: [...new Set([...(w._fx?.used || []), ...used])] };
  return delta;
}

function checkLock(w, game) {
  if (IN_PLAY[game] && w[IN_PLAY[game]]) return;
  const lock = liveEffects(w).find(e => e.t === "lock" && (e.g === "*" || e.g === game));
  if (lock) {
    const min = Math.ceil((lock.until - deps.now()) / 60);
    throw new BetError(`${lock.g === "*" ? "Every game" : GAME_LABEL[game]} closed to you for ${min} min, ${ITEMS[lock.id].name}${lock.by ? ` from ${lock.by}` : ""}`);
  }
}

/* ---- Curses: bought by one player, landed on another. The worker carries them between the two. ---- */
export const CURSE_HOUR = 3600, JINX_WINS = 5, PICKPOCKET_PCT = 10, PICKPOCKET_MAX = 5000;

// the caster pays first; the price is gone whatever the target had in store
// a curse that touches another player's AI needs the caster to take the blame, box ticked
export function curseCast(w, id, consent = false) {
  const item = Object.hasOwn(ITEMS, id) ? ITEMS[id] : null;
  if (!item || item.cat !== "curse") throw new BetError("Curse not found");
  if (item.consent && consent !== true) throw new BetError("Tick the box: you alone are responsible");
  if (rankOf(w).index < item.rank) throw new BetError(`Rank ${RANKS[item.rank][0]} required`);
  const price = scaledPrice(w, item.price);
  stake(w, price, false);
  addEvent(w, -price, `Curse, ${item.name}`, "shop");
  return item;
}

// what happens on the target: no way to dodge it
export function curseReceive(w, id, from) {
  const item = ITEMS[id], kind = id.split(":")[1], now = deps.now();
  let stolen = 0;
  if (kind === "jinx") w.curses.jinx += JINX_WINS;
  else if (kind === "cloud") w.curses.cloud_until = Math.max(w.curses.cloud_until, now) + CURSE_HOUR;
  else if (kind === "freeze") w.curses.freeze_until = Math.max(w.curses.freeze_until, now) + CURSE_HOUR;
  else if (kind === "pickpocket") {
    stolen = Math.min(PICKPOCKET_MAX, floor(Math.max(0, w.balance) * PICKPOCKET_PCT / 100));
    w.balance -= stolen;
  }
  let spins = 0;
  const e = item.effect;
  if (e) {
    const cut = Math.min(e.cap ?? Infinity, floor(Math.max(0, w.balance) * (e.pct || 0) / 100));
    if (e.t === "steal") stolen = cut;
    else if (e.t === "burn") w.balance -= cut;
    else if (e.t === "spins") { spins = Math.min(e.n, w.boosts.free_spins); w.boosts.free_spins -= spins; }
    else addEffect(w, item, from);
    if (e.t === "burn") { addEvent(w, -cut, `${item.name} from ${from}`, "curse"); return { outcome: "hit", stolen: 0, spins }; }
  }
  w.balance -= e?.t === "steal" ? stolen : 0;
  addEvent(w, -stolen, `${item.name} from ${from}`, "curse");
  return { outcome: "hit", stolen, spins };
}

function shopEquip(w, body) {
  if (typeof body.id !== "string" || !w.owned.includes(body.id)) throw new BetError("Item not owned");
  const [cat, name] = body.id.split(":");
  w.equipped[cat] = name;
  return { ok: true };
}

function shopChest(w, body) {
  const kind = body.chest;
  if (!Object.hasOwn(CHESTS, kind)) throw new BetError("Unknown chest");
  const chest = CHESTS[kind];
  let paid = 0;
  if ((w.free_chests[kind] || 0) > 0) w.free_chests[kind] -= 1;
  else {
    if (rankOf(w).index < chest.rank) throw new BetError(`Rank ${RANKS[chest.rank][0]} required`);
    paid = chestPrice(w, chest.price);
    stake(w, paid, false);
  }
  const table = chest.table;
  let [, rkind, value, rarity] = rng.weighted(table, table.map(t => t[0]));
  let item = null;
  if (rkind === "exclusive") {
    const missing = EXCLUSIVES.filter(i => !w.owned.includes(i));
    if (missing.length) item = ITEMS[rng.choice(missing)];
    else { rkind = "tokens"; value = 10000; }
  }
  if (rkind === "cosmetic") {
    const missing = CATALOG.filter(i => (i.cat === "theme" || i.cat === "back") && i.price && !w.owned.includes(i.id)).map(i => i.id);
    if (missing.length) item = ITEMS[rng.choice(missing)];
    else { rkind = "tokens"; value = 3000; rarity = "rare"; }
  }
  if (item) w.owned.push(item.id);
  else grant(w, rkind, value);
  const label = rewardLabel(rkind, value, item);
  addHistory(w, "coffre", paid, rkind === "tokens" ? value : 0, label);
  missionEvent(w, "chest_open");
  return {
    reward: { label, rarity, kind: rkind, item: item ? item.id : null, amount: !item && rkind === "tokens" ? value : 0 },
    pool: table.map(([, k, v, r]) => ({ label: rewardLabel(k, v), rarity: r })),
    weights: table.map(t => t[0]),
  };
}

function missionsClaim(w, body) {
  ensureMissions(w);
  const ms = w.missions;
  if (body.id === "bonus") {
    if (ms.bonus_claimed || !ms.list.every(m => m.claimed)) throw new BetError("Bonus unavailable");
    ms.bonus_claimed = true;
    w.free_chests.maison += 1;
    return { ok: true };
  }
  const m = ms.list.find(x => x.id === body.id);
  if (!m) throw new BetError("Unknown mission");
  const [label, target, , reward] = MISSION_POOL[m.id];
  if (m.claimed || m.progress < target) throw new BetError("Mission not finished");
  m.claimed = true;
  w.balance += reward;
  addEvent(w, reward, `Mission, ${label}`, "mission");
  return { ok: true };
}

export const ACTIONS = { "shop/buy": shopBuy, "shop/equip": shopEquip, "shop/chest": shopChest, "missions/claim": missionsClaim };

export function publicWallet(w, since = 0) {
  ensureMissions(w);
  const missions = w.missions.list.map(m => {
    const [label, target, , reward] = MISSION_POOL[m.id];
    return { id: m.id, label, target, reward, progress: m.progress, claimed: m.claimed };
  });
  const pick = ["balance", "earned_total", "wagered_total", "won_total", "biggest_win", "owned", "equipped",
    "boosts", "free_chests", "jackpot"];
  return {
    ...Object.fromEntries(pick.map(k => [k, w[k]])),
    events: w.events.filter(e => e.id > since && (e.source || "claude") === "claude").slice(-15),
    curse_events: w.events.filter(e => e.id > since && e.source === "curse").slice(-5),
    curses: w.curses,
    effects: liveEffects(w).map(({ id, t, n, until, fx, by }) => ({ id, t, n, until, fx, by })),
    price_mult: priceMult(w),
    last_event: w.event_seq,
    rank: rankOf(w),
    missions,
    missions_bonus: w.missions.bonus_claimed,
    roulette_last: w.roulette_last || [],
    crash_last: w.crash_last || [],
    now: floor(deps.now()),
  };
}

const RARITIES = ["common", "rare", "epic", "legendary"];

export function publicShop() {
  const odds = table => {
    const sum = table.reduce((a, t) => a + t[0], 0);
    return RARITIES.filter(r => table.some(t => t[3] === r))
      .map(r => ({ rarity: r, pct: round(table.filter(t => t[3] === r).reduce((a, t) => a + t[0], 0) * 100 / sum, 1) }));
  };
  return {
    catalog: CATALOG,
    chests: Object.fromEntries(Object.entries(CHESTS).map(([k, c]) => [k, { name: c.name, price: c.price, rank: c.rank, odds: odds(c.table) }])),
    rank_basis: "earned",
    tiers: TIERS,
    ranks: RANKS.map(([name, at, claude_bonus, daily], i) => ({ name, at, claude_bonus, daily, tier: floor(i / 10) })),
  };
}

// single entry point for a game or shop action
export function handle(w, route, body) {
  const fn = route.startsWith("play/") ? Object.hasOwn(GAMES, route.slice(5)) && GAMES[route.slice(5)]
    : Object.hasOwn(ACTIONS, route) && ACTIONS[route];
  if (!fn) return null;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BetError("Invalid request");
  const game = route.startsWith("play/") ? route.slice(5) : null;
  let result;
  try {
    if (game) {
      checkLock(w, game);
      const caps = liveEffects(w).filter(e => e.t === "betcap").map(e => e.max);
      w._betcap = caps.length ? Math.min(...caps) : 0;
    }
    w._fx = null;
    result = fn(w, body);
    if (w._fx) {
      if (typeof result.payout === "number") result.payout += w._fx.delta;
      result.effects = w._fx.used;
      result.effect_delta = w._fx.delta;
    }
  } finally {
    delete w._betcap;
    delete w._fx;
  }
  result.balance = w.balance;
  return result;
}
