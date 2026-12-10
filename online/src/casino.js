// Règles du casino, portées depuis server.py et wallet.py.
// Toutes les fonctions travaillent sur un portefeuille `w` en mémoire ; le stockage est ailleurs.
import { rng } from "./rng.js";

export class BetError extends Error {}

// remplaçables par les tests, comme new_shoe et now dans la version Python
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

// nom, seuil misé, bonus sur les gains Claude (%), bonus du jour
export const RANKS = [
  ["Visiteur", 0, 0, 200],
  ["Habitué", 5_000, 10, 300],
  ["Initié", 25_000, 20, 450],
  ["Mécène", 100_000, 35, 700],
  ["Légende", 500_000, 50, 1000],
];

export const MISSION_POOL = {
  spins20: ["Lance 20 fois la machine", 20, "slots_spin", 400],
  slotwin5: ["Gagne 5 fois à la machine", 5, "slots_win", 500],
  roul10: ["Joue 10 tours de roulette", 10, "roulette_spin", 400],
  plein: ["Touche un numéro plein à la roulette", 1, "roulette_straight", 1500],
  bj5: ["Gagne 5 mains de blackjack", 5, "bj_win", 600],
  bjnat: ["Obtiens un blackjack naturel", 1, "bj_natural", 800],
  wager5k: ["Mise 5 000 jetons au total", 5000, "wager", 700],
  claude30: ["Termine 30 réponses avec ton IA", 30, "claude_stop", 600],
  chest1: ["Ouvre un coffre", 1, "chest_open", 300],
  double: ["Double et gagne au blackjack", 1, "bj_double_win", 700],
  minescash: ["Encaisse un gain aux Mines", 1, "mines_cash", 500],
  crash2: ["Encaisse à ×2 ou plus au Crash", 1, "crash_x2", 600],
  poker: ["Fais une quinte ou mieux au poker", 1, "poker_big", 900],
};

export function defaultWallet() {
  return {
    balance: START_BALANCE, earned_total: 0, wagered_total: 0, won_total: 0, biggest_win: 0,
    last_daily: "", event_seq: 0, events: [], history: [],
    owned: ["theme:papier", "back:bordeaux"],
    equipped: { theme: "papier", back: "bordeaux" },
    boosts: { free_spins: 0, lucky: 0, insurance: 0, claude_x2_until: 0 },
    free_chests: { maison: 0, noir: 0 },
    jackpot: JACKPOT_SEED,
    missions: { date: "", list: [], bonus_claimed: false },
  };
}

export function normalize(w) {
  const d = defaultWallet();
  for (const k of Object.keys(d)) if (!(k in w)) w[k] = d[k];
  return w;
}

export function addEvent(w, amount, label, source = "claude") {
  w.event_seq += 1;
  w.events.push({ id: w.event_seq, amount, label, source, ts: floor(deps.now()) });
  w.events = w.events.slice(-40);
}

export function rankOf(w) {
  const xp = w.wagered_total;
  let idx = 0;
  RANKS.forEach((r, i) => { if (xp >= r[1]) idx = i; });
  const [name, base, claude_bonus, daily] = RANKS[idx];
  const nxt = RANKS[idx + 1] || null;
  const progress = nxt ? (xp - base) / (nxt[1] - base) : 1;
  return { index: idx, name, claude_bonus, daily, next: nxt ? nxt[0] : null, next_at: nxt ? nxt[1] : null,
    xp, progress: round(progress, 4) };
}

export function addHistory(w, game, bet, payout, detail) {
  w.history.push({ game, bet, payout, detail, ts: floor(deps.now()) });
  w.history = w.history.slice(-30);
  const before = rankOf(w).index;
  w.wagered_total += bet;
  if (rankOf(w).index > before) {
    // chaque nouveau rang offre un Coffre noir
    w.free_chests.noir = (w.free_chests.noir || 0) + 1;
    addEvent(w, 0, `Rang ${rankOf(w).name}`, "rank");
  }
  if (bet) missionEvent(w, "wager", bet);
  w.won_total += payout;
  w.biggest_win = Math.max(w.biggest_win, payout - bet);
}

// tirage du jour reproductible : les mêmes missions toute la journée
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

export function missionEvent(w, event, amount = 1) {
  ensureMissions(w);
  for (const m of w.missions.list) {
    const [, target, ev] = MISSION_POOL[m.id];
    if (ev === event && !m.claimed) m.progress = Math.min(target, m.progress + amount);
  }
}

export function stake(w, amount) {
  if (!isInt(amount) || amount <= 0) throw new BetError("Mise invalide");
  if (amount > w.balance) throw new BetError("Solde insuffisant");
  w.balance -= amount;
}

/* ================= Gains Claude Code ================= */

export const REWARDS = { Stop: [25, "Réponse terminée"], PostToolUse: [5, "Outil utilisé"] };
// une très grosse journée d'IA rapporte environ 6 000 : au-delà, rien. Un script qui simule des événements
// ne gagne donc jamais plus qu'un vrai gros utilisateur.
export const AI_DAILY_CAP = 6000;

export function earn(w, event) {
  const rank = rankOf(w);
  const day = today();
  let gained = 0;
  if (w.last_daily !== day) {
    w.last_daily = day;
    w.balance += rank.daily;
    w.earned_total += rank.daily;
    gained += rank.daily;
    addEvent(w, rank.daily, `Bonus du jour, ${rank.name}`);
  }
  if (REWARDS[event]) {
    let [amount, label] = REWARDS[event];
    amount = floor(amount * (100 + rank.claude_bonus) / 100);
    if (w.boosts.claude_x2_until > deps.now()) {
      amount *= 2;
      label += ", doublé";
    }
    if (w.ai_day !== day) {
      w.ai_day = day;
      w.ai_today = 0;
    }
    amount = Math.min(amount, AI_DAILY_CAP - w.ai_today);
    if (amount <= 0) return gained;
    w.ai_today += amount;
    if (event === "Stop") missionEvent(w, "claude_stop");
    w.balance += amount;
    w.earned_total += amount;
    gained += amount;
    addEvent(w, amount, label);
  }
  return gained;
}

/* ================= Machine à sous (RTP ≈ 95,7 %) ================= */

const SYMBOLS = { cherry: 30, lemon: 25, bell: 18, star: 12, diamond: 8, seven: 5, spark: 2 };
const TRIPLE = { cherry: 5, lemon: 8, bell: 15, star: 30, diamond: 60, seven: 150, spark: 777 };
const NAMES_FR = { cherry: "cœurs", lemon: "trèfles", bell: "piques", star: "étoiles", diamond: "carreaux",
  seven: "sept", spark: "étincelles" };
export const FREE_SPIN_BET = 25;

export function slotPay([a, b, c]) {
  const r = [a, b, c], count = s => r.filter(x => x === s).length;
  if (a === b && b === c) return [TRIPLE[a], `Triple ${a}`];
  if (count("spark") === 2) return [25, "Deux étincelles"];
  if (count("cherry") === 2) return [2, "Deux cœurs"];
  if (a === b) return [1, "Paire, mise rendue"];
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
    stake(w, bet);
    // 2 % de chaque mise payante nourrit le jackpot progressif
    w.jackpot += Math.max(1, floor(bet * 2 / 100));
  }
  const names = Object.keys(SYMBOLS), weights = Object.values(SYMBOLS);
  const reels = [0, 1, 2].map(() => rng.weighted(names, weights));
  let [mult, label] = slotPay(reels);
  if (label.startsWith("Triple")) label = `Triple ${NAMES_FR[reels[0]]}`;
  let payout = bet * mult, jackpot = 0;
  if (reels.every(r => r === "spark") && !free) {
    jackpot = w.jackpot;
    payout += jackpot;
    w.jackpot = JACKPOT_SEED;
    label = "JACKPOT";
  }
  let lucky = false;
  if (mult > 1 && b.lucky > 0) {
    b.lucky -= 1;
    payout *= 2;
    lucky = true;
    label += ", doublé par le porte-bonheur";
  }
  const cnt = s => reels.filter(x => x === s).length;
  const near = !payout && (cnt("spark") === 2 || cnt("seven") === 2);
  w.balance += payout;
  addHistory(w, "slots", free ? 0 : bet, payout, reels.join(" "));
  missionEvent(w, "slots_spin");
  if (mult > 1) missionEvent(w, "slots_win");
  return { reels, multiplier: mult, label, payout, free, jackpot_won: jackpot, lucky, near_miss: near };
}

/* ================= Roulette européenne ================= */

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
  if (!Object.hasOwn(table, kind)) throw new BetError("Type de pari inconnu");
  if (n === 0) return [false, 0];
  return table[kind];
}

export function playRoulette(w, body) {
  const bets = body.bets;
  if (!Array.isArray(bets) || !bets.length || bets.length > 60) throw new BetError("Aucun pari");
  let total = 0;
  for (const b of bets) {
    if (!b || typeof b !== "object") throw new BetError("Pari invalide");
    if (!isInt(b.amount) || b.amount <= 0) throw new BetError("Mise invalide");
    if (b.type === "number" && !(isInt(b.value) && b.value >= 0 && b.value <= 36)) throw new BetError("Numéro invalide");
    if ((b.type === "dozen" || b.type === "column") && ![1, 2, 3].includes(b.value)) throw new BetError("Valeur invalide");
    rouletteWin(b.type, b.value, 1);
    total += b.amount;
  }
  stake(w, total);
  const n = rng.int(37);
  let payout = 0;
  for (const b of bets) {
    const [won, mult] = rouletteWin(b.type, b.value, n);
    if (won) payout += b.amount * mult;
  }
  let refund = 0;
  if (payout === 0 && w.boosts.insurance > 0) {
    w.boosts.insurance -= 1;
    refund = floor(total / 2);
  }
  w.balance += payout + refund;
  const color = n === 0 ? "green" : REDS.has(n) ? "red" : "black";
  addHistory(w, "roulette", total, payout + refund, `${n} ${color}`);
  w.roulette_last = [n, ...(w.roulette_last || [])].slice(0, 12);
  missionEvent(w, "roulette_spin");
  if (bets.some(b => b.type === "number" && b.value === n)) missionEvent(w, "roulette_straight");
  return { number: n, color, payout, total, refund };
}

/* ================= Blackjack (6 jeux, croupier reste sur 17, BJ payé 3:2) ================= */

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
      missionEvent(w, "bj_win");
      if (x.doubled) missionEvent(w, "bj_double_win");
    }
    if (outcome === "blackjack") missionEvent(w, "bj_natural");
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
    if (h) throw new BetError("Une main est déjà en cours");
    stake(w, body.bet);
    const shoe = deps.newShoe().slice(0, 40);
    const player = [shoe.pop(), shoe.pop()];
    h = { shoe, hands: [{ cards: player, bet: body.bet, doubled: false, done: false }], active: 0,
      dealer: [shoe.pop(), shoe.pop()] };
    w.bj_hand = h;
    const pbj = total(player) === 21, dbj = total(h.dealer) === 21;
    if (h.dealer[0][0] === "A" && !pbj) {
      // As visible : le croupier propose l'assurance avant de regarder sa carte cachée
      h.offer = true;
      return bjView(h);
    }
    if (pbj || dbj) return bjFinish(w, h, pbj && dbj ? "push" : pbj ? "blackjack" : "lose");
    return bjView(h);
  }
  if (!h) throw new BetError("Aucune main en cours");
  if ((action === "insure" || action === "decline") && !h.offer) throw new BetError("Pas d'assurance proposée");
  if (h.offer) {
    if (action === "insure") {
      const ins = floor(h.hands[0].bet / 2);
      stake(w, ins);
      h.insured = ins;
    }
    h.offer = false;
    if (total(h.dealer) === 21) {
      // l'assurance paie 2 pour 1 : mise d'assurance rendue plus deux fois sa valeur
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
    if (hand.cards.length !== 2) throw new BetError("Doubler seulement sur deux cartes");
    stake(w, hand.bet);
    hand.bet *= 2;
    hand.doubled = true;
    hand.cards.push(h.shoe.pop());
    hand.done = true;
    return bjNext(w, h);
  }
  if (action === "split") {
    if (!canSplit(h)) throw new BetError("Séparer seulement une paire");
    stake(w, hand.bet);
    const [a, b] = hand.cards, aces = a[0] === "A";
    h.hands = [a, b].map(c => ({ cards: [c, h.shoe.pop()], bet: hand.bet, doubled: false, done: aces }));
    return bjNext(w, h);
  }
  throw new BetError("Action inconnue");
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
  addHistory(w, "mines", g.bet, payout, `${g.revealed.length} cases, ${g.mines.length} mines`);
  if (payout > g.bet) missionEvent(w, "mines_cash");
  w.mines_game = null;
  return minesView(g, { done: true, payout, mines: g.mines, ...extra });
}

export function playMines(w, body) {
  const action = body.action, g = w.mines_game || null;
  if (action === "state") return g ? minesView(g) : { idle: true };
  if (action === "start") {
    if (g) throw new BetError("Une partie est déjà en cours");
    const n = body.mines;
    if (!isInt(n) || n < 1 || n > 24) throw new BetError("Entre 1 et 24 mines");
    stake(w, body.bet);
    const ng = { bet: body.bet, mines: rng.sample(MINES_CELLS, n).sort((a, b) => a - b), revealed: [] };
    w.mines_game = ng;
    return minesView(ng);
  }
  if (!g) throw new BetError("Aucune partie en cours");
  const mult = () => floor(g.bet * minesMult(g.revealed.length, g.mines.length));
  if (action === "reveal") {
    const i = body.index;
    if (!isInt(i) || i < 0 || i >= MINES_CELLS) throw new BetError("Case invalide");
    if (g.revealed.includes(i)) throw new BetError("Case déjà retournée");
    if (g.mines.includes(i)) return minesEnd(w, g, 0, { safe: false, hit: i });
    g.revealed.push(i);
    if (g.revealed.length === MINES_CELLS - g.mines.length) return minesEnd(w, g, mult(), { safe: true });
    return minesView(g, { safe: true });
  }
  if (action === "cashout") return minesEnd(w, g, mult());
  throw new BetError("Action inconnue");
}

/* ================= Crash (avantage 3 %) ================= */

export const CRASH_SPEED = 0.12;

export const crashPoint = u => Math.max(1, floor(Number((0.97 / (1 - u) * 100).toFixed(6))) / 100);
export const crashMult = t => floor(Math.exp(CRASH_SPEED * Math.max(0, t)) * 100) / 100;

function crashEnd(w, g, payout, cashedAt = null) {
  w.balance += payout;
  addHistory(w, "crash", g.bet, payout, `crash ×${g.crash}`);
  if (cashedAt && cashedAt >= 2) missionEvent(w, "crash_x2");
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
    if (g) throw new BetError("Une partie est déjà en cours");
    const auto = body.auto ?? null;
    if (auto !== null && (typeof auto !== "number" || !Number.isFinite(auto) || auto < 1.01 || auto > 1000)) {
      throw new BetError("Encaissement automatique entre ×1,01 et ×1000");
    }
    stake(w, body.bet);
    w.crash_game = { bet: body.bet, crash: crashPoint(rng.random()), t0: deps.now(), auto };
    return { done: false, bet: body.bet, elapsed: 0, multiplier: 1, auto };
  }
  if (!g) {
    if (action === "state") return { idle: true };
    throw new BetError("Aucune partie en cours");
  }
  const ended = crashResolve(w, g);
  if (ended) return ended;
  const elapsed = deps.now() - g.t0;
  if (action === "state") return { done: false, bet: g.bet, elapsed: round(elapsed, 3), multiplier: crashMult(elapsed), auto: g.auto };
  if (action === "cashout") {
    const m = crashMult(elapsed);
    return crashEnd(w, g, floor(g.bet * m), m);
  }
  throw new BetError("Action inconnue");
}

/* ================= Vidéo poker, Jacks or Better 9/6 ================= */

export const POKER_PAY = { royal: 800, straight_flush: 50, four: 25, full: 9, flush: 6, straight: 4, three: 3, two_pair: 2, jacks: 1 };
const POKER_NAMES = { royal: "Quinte flush royale", straight_flush: "Quinte flush", four: "Carré", full: "Full",
  flush: "Couleur", straight: "Quinte", three: "Brelan", two_pair: "Deux paires", jacks: "Valets ou mieux" };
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
    if (g) throw new BetError("Une main est déjà en cours");
    stake(w, body.bet);
    const d = deps.pokerDeck();
    const ng = { bet: body.bet, cards: [d.pop(), d.pop(), d.pop(), d.pop(), d.pop()], deck: d.slice(-5) };
    w.poker_game = ng;
    return pokerView(ng);
  }
  if (!g) throw new BetError("Aucune main en cours");
  if (action === "draw") {
    const hold = body.hold;
    if (!Array.isArray(hold) || new Set(hold).size !== hold.length || hold.some(i => !isInt(i) || i < 0 || i >= 5)) {
      throw new BetError("Cartes gardées invalides");
    }
    g.cards = g.cards.map((c, i) => (hold.includes(i) ? c : g.deck.pop()));
    const [key, name] = pokerRank(g.cards);
    const payout = g.bet * (POKER_PAY[key] || 0);
    w.balance += payout;
    addHistory(w, "poker", g.bet, payout, name || "rien");
    if (["full", "four", "straight_flush", "royal", "flush", "straight"].includes(key)) missionEvent(w, "poker_big");
    w.poker_game = null;
    return pokerView(g, { done: true, payout });
  }
  throw new BetError("Action inconnue");
}

export const GAMES = { slots: playSlots, roulette: playRoulette, blackjack: playBlackjack, mines: playMines,
  crash: playCrash, poker: playPoker };

/* ================= La Maison ================= */

export const CATALOG = [
  { id: "free10", cat: "boost", name: "Dix tours offerts", desc: "Dix tours de machine à 25 jetons, sans rien miser.", price: 600, rank: 0 },
  { id: "lucky", cat: "boost", name: "Porte-bonheur", desc: "Ton prochain vrai gain à la machine est doublé.", price: 900, rank: 0 },
  { id: "insurance", cat: "boost", name: "Assurance", desc: "Ta prochaine roulette perdue te rend la moitié de la mise.", price: 700, rank: 0 },
  { id: "claude2", cat: "boost", name: "Claude ×2", desc: "Tes gains Claude Code doublent pendant une heure.", price: 1500, rank: 1 },
  { id: "theme:papier", cat: "theme", name: "Papier", desc: "Le beige de la Maison.", price: 0, rank: 0 },
  { id: "theme:nuit", cat: "theme", name: "Nuit", desc: "Les lumières baissent.", price: 3000, rank: 0 },
  { id: "theme:tapis", cat: "theme", name: "Tapis", desc: "Le vert des tables privées.", price: 8000, rank: 1 },
  { id: "theme:bordeaux", cat: "theme", name: "Salon", desc: "Le salon bordeaux des initiés.", price: 20000, rank: 2 },
  { id: "theme:or", cat: "theme", name: "Or", desc: "Seulement dans les coffres.", price: null, rank: 0 },
  { id: "back:bordeaux", cat: "back", name: "Bordeaux", desc: "Le dos maison.", price: 0, rank: 0 },
  { id: "back:noir", cat: "back", name: "Noir", desc: "Sobre, presque menaçant.", price: 1500, rank: 0 },
  { id: "back:rayures", cat: "back", name: "Rayures", desc: "Rayures rouges de croupier.", price: 2500, rank: 0 },
  { id: "back:etoile", cat: "back", name: "Étincelle", desc: "L'étincelle du jackpot au dos de chaque carte.", price: 5000, rank: 2 },
  { id: "back:or", cat: "back", name: "Or", desc: "Introuvable en boutique. Seulement dans les coffres.", price: null, rank: 0 },
];
const ITEMS = Object.fromEntries(CATALOG.map(i => [i.id, i]));
const EXCLUSIVES = ["theme:or", "back:or"];

export const CHESTS = {
  maison: { name: "Coffre de la Maison", price: 1200, rank: 0, table: [
    [30, "tokens", 400, "commun"], [24, "tokens", 1000, "commun"], [10, "tokens", 2500, "rare"],
    [16, "free10", 1, "rare"], [10, "lucky", 1, "rare"], [6, "insurance", 1, "commun"],
    [3, "cosmetic", 1, "épique"], [1, "exclusive", 1, "légendaire"]] },
  noir: { name: "Coffre noir", price: 6000, rank: 2, table: [
    [30, "tokens", 2000, "commun"], [25, "tokens", 5000, "rare"], [8, "tokens", 15000, "épique"],
    [12, "claude2", 1, "rare"], [10, "free10", 3, "rare"], [10, "cosmetic", 1, "épique"],
    [5, "exclusive", 1, "légendaire"]] },
};

const fmt = n => n.toLocaleString("fr-FR").replace(/\s/g, " ");

function rewardLabel(kind, value, item = null) {
  if (kind === "tokens") return `${fmt(value)} jetons`;
  if (kind === "exclusive" && !item) return "Exclusivité Or";
  if (kind === "cosmetic" && !item) return "Objet de collection";
  if ((kind === "cosmetic" || kind === "exclusive") && item) return `${item.cat === "theme" ? "Thème" : "Dos"} ${item.name}`;
  const names = { free10: "Dix tours offerts", lucky: "Porte-bonheur", insurance: "Assurance", claude2: "Claude ×2" };
  return names[kind] + (value > 1 ? ` ×${value}` : "");
}

function grant(w, kind, value) {
  const b = w.boosts;
  if (kind === "tokens") w.balance += value;
  else if (kind === "free10") b.free_spins += 10 * value;
  else if (kind === "lucky") b.lucky += value;
  else if (kind === "insurance") b.insurance += value;
  else if (kind === "claude2") b.claude_x2_until = Math.max(b.claude_x2_until, deps.now()) + 3600 * value;
}

function shopBuy(w, body) {
  const item = ITEMS[body.id];
  if (!item || item.price === null || !Object.hasOwn(ITEMS, body.id)) throw new BetError("Objet introuvable");
  if (rankOf(w).index < item.rank) throw new BetError(`Rang ${RANKS[item.rank][0]} requis`);
  if (item.cat !== "boost" && w.owned.includes(item.id)) throw new BetError("Déjà dans ta collection");
  if (item.price > 0) stake(w, item.price);
  if (item.cat === "boost") grant(w, item.id, 1);
  else {
    w.owned.push(item.id);
    w.equipped[item.cat] = item.id.split(":")[1];
  }
  addEvent(w, -item.price, `Achat, ${item.name}`, "shop");
  return { ok: true, item: item.id };
}

function shopEquip(w, body) {
  if (typeof body.id !== "string" || !w.owned.includes(body.id)) throw new BetError("Objet non possédé");
  const [cat, name] = body.id.split(":");
  w.equipped[cat] = name;
  return { ok: true };
}

function shopChest(w, body) {
  const kind = body.chest;
  if (!Object.hasOwn(CHESTS, kind)) throw new BetError("Coffre inconnu");
  const chest = CHESTS[kind];
  let paid = 0;
  if ((w.free_chests[kind] || 0) > 0) w.free_chests[kind] -= 1;
  else {
    if (rankOf(w).index < chest.rank) throw new BetError(`Rang ${RANKS[chest.rank][0]} requis`);
    stake(w, chest.price);
    paid = chest.price;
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
    const missing = CATALOG.filter(i => i.cat !== "boost" && i.price && !w.owned.includes(i.id)).map(i => i.id);
    if (missing.length) item = ITEMS[rng.choice(missing)];
    else { rkind = "tokens"; value = 3000; rarity = "rare"; }
  }
  if (item) w.owned.push(item.id);
  else grant(w, rkind, value);
  const label = rewardLabel(rkind, value, item);
  addHistory(w, "coffre", paid, rkind === "tokens" ? value : 0, label);
  missionEvent(w, "chest_open");
  return {
    reward: { label, rarity, kind: rkind, item: item ? item.id : null },
    pool: table.map(([, k, v, r]) => ({ label: rewardLabel(k, v), rarity: r })),
    weights: table.map(t => t[0]),
  };
}

function missionsClaim(w, body) {
  ensureMissions(w);
  const ms = w.missions;
  if (body.id === "bonus") {
    if (ms.bonus_claimed || !ms.list.every(m => m.claimed)) throw new BetError("Bonus indisponible");
    ms.bonus_claimed = true;
    w.free_chests.maison += 1;
    return { ok: true };
  }
  const m = ms.list.find(x => x.id === body.id);
  if (!m) throw new BetError("Mission inconnue");
  const [label, target, , reward] = MISSION_POOL[m.id];
  if (m.claimed || m.progress < target) throw new BetError("Mission pas terminée");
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
    last_event: w.event_seq,
    rank: rankOf(w),
    missions,
    missions_bonus: w.missions.bonus_claimed,
    roulette_last: w.roulette_last || [],
    crash_last: w.crash_last || [],
    now: floor(deps.now()),
  };
}

const RARITIES = ["commun", "rare", "épique", "légendaire"];

export function publicShop() {
  const odds = table => {
    const sum = table.reduce((a, t) => a + t[0], 0);
    return RARITIES.filter(r => table.some(t => t[3] === r))
      .map(r => ({ rarity: r, pct: round(table.filter(t => t[3] === r).reduce((a, t) => a + t[0], 0) * 100 / sum, 1) }));
  };
  return {
    catalog: CATALOG,
    chests: Object.fromEntries(Object.entries(CHESTS).map(([k, c]) => [k, { name: c.name, price: c.price, rank: c.rank, odds: odds(c.table) }])),
    ranks: RANKS.map(([name, at, claude_bonus, daily]) => ({ name, at, claude_bonus, daily })),
  };
}

// point d'entrée unique pour une action de jeu ou de boutique
export function handle(w, route, body) {
  const fn = route.startsWith("play/") ? Object.hasOwn(GAMES, route.slice(5)) && GAMES[route.slice(5)]
    : Object.hasOwn(ACTIONS, route) && ACTIONS[route];
  if (!fn) return null;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BetError("Requête invalide");
  const result = fn(w, body);
  result.balance = w.balance;
  return result;
}
