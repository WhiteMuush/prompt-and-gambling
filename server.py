"""Prompt & Gambling : serveur local (stdlib uniquement). Tirages côté serveur, jamais côté navigateur."""
import json
import signal
import os
import secrets
import sys
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import math  # noqa: E402
import time  # noqa: E402
from wallet import (wallet, add_history, add_event, rank_of, ensure_missions,  # noqa: E402
                    mission_event, MISSION_POOL, JACKPOT_SEED, RANKS)

HOST = os.environ.get("CASINO_HOST", "127.0.0.1")
PORT = int(os.environ.get("CASINO_PORT", "7777"))
# port vu par le navigateur, différent de PORT quand un conteneur le republie ailleurs
PUBLIC_PORT = int(os.environ.get("CASINO_PUBLIC_PORT", PORT))
rng = secrets.SystemRandom()

class BetError(Exception):
    pass

def stake(w, amount):
    if not isinstance(amount, int) or isinstance(amount, bool) or amount <= 0:
        raise BetError("Mise invalide")
    if amount > w["balance"]:
        raise BetError("Solde insuffisant")
    w["balance"] -= amount

# ---------- Machine à sous (RTP calculé ≈ 95,7 %) ----------
SYMBOLS = {"cherry": 30, "lemon": 25, "bell": 18, "star": 12, "diamond": 8, "seven": 5, "spark": 2}
TRIPLE = {"cherry": 5, "lemon": 8, "bell": 15, "star": 30, "diamond": 60, "seven": 150, "spark": 777}

def slot_pay(r):
    a, b, c = r
    if a == b == c:
        return TRIPLE[a], f"Triple {a}"
    if r.count("spark") == 2:
        return 25, "Deux étincelles"
    if r.count("cherry") == 2:
        return 2, "Deux cœurs"
    if a == b:
        return 1, "Paire, mise rendue"
    return 0, ""

FREE_SPIN_BET = 25
NAMES_FR = {"cherry": "cœurs", "lemon": "trèfles", "bell": "piques", "star": "étoiles",
            "diamond": "carreaux", "seven": "sept", "spark": "étincelles"}

def play_slots(w, body):
    b = w["boosts"]
    free = bool(body.get("free")) and b["free_spins"] > 0
    if free:
        bet = FREE_SPIN_BET
        b["free_spins"] -= 1
    else:
        bet = body.get("bet")
        stake(w, bet)
        # 2 % de chaque mise payante nourrit le jackpot progressif
        w["jackpot"] += max(1, bet * 2 // 100)
    names, weights = list(SYMBOLS), list(SYMBOLS.values())
    reels = rng.choices(names, weights=weights, k=3)
    mult, label = slot_pay(reels)
    if label.startswith("Triple"):
        label = f"Triple {NAMES_FR[reels[0]]}"
    payout = bet * mult
    jackpot = 0
    if reels == ["spark"] * 3 and not free:
        jackpot = w["jackpot"]
        payout += jackpot
        w["jackpot"] = JACKPOT_SEED
        label = "JACKPOT"
    lucky = False
    if mult > 1 and b["lucky"] > 0:
        b["lucky"] -= 1
        payout *= 2
        lucky = True
        label += ", doublé par le porte-bonheur"
    near = not payout and (reels.count("spark") == 2 or reels.count("seven") == 2 or reels[:2] in (["spark"] * 2, ["seven"] * 2))
    w["balance"] += payout
    add_history(w, "slots", 0 if free else bet, payout, " ".join(reels))
    mission_event(w, "slots_spin")
    if mult > 1:
        mission_event(w, "slots_win")
    return {"reels": reels, "multiplier": mult, "label": label, "payout": payout, "free": free,
            "jackpot_won": jackpot, "lucky": lucky, "near_miss": near}

# ---------- Roulette européenne ----------
REDS = {1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36}

def roulette_win(kind, value, n):
    if kind == "number":
        return n == value, 36
    if n == 0:
        return False, 0
    table = {
        "red": (n in REDS, 2), "black": (n not in REDS, 2),
        "even": (n % 2 == 0, 2), "odd": (n % 2 == 1, 2),
        "low": (n <= 18, 2), "high": (n >= 19, 2),
        "dozen": ((n - 1) // 12 + 1 == value, 3),
        "column": ((n - 1) % 3 + 1 == value, 3),
    }
    if kind not in table:
        raise BetError("Type de pari inconnu")
    return table[kind]

def play_roulette(w, body):
    bets = body.get("bets")
    if not isinstance(bets, list) or not bets or len(bets) > 60:
        raise BetError("Aucun pari")
    total = 0
    for b in bets:
        a = b.get("amount")
        if not isinstance(a, int) or a <= 0:
            raise BetError("Mise invalide")
        if b.get("type") == "number" and b.get("value") not in range(37):
            raise BetError("Numéro invalide")
        if b.get("type") in ("dozen", "column") and b.get("value") not in (1, 2, 3):
            raise BetError("Valeur invalide")
        roulette_win(b.get("type"), b.get("value"), 1)
        total += a
    stake(w, total)
    n = rng.randrange(37)
    payout = 0
    for b in bets:
        won, mult = roulette_win(b["type"], b.get("value"), n)
        if won:
            payout += b["amount"] * mult
    refund = 0
    if payout == 0 and w["boosts"]["insurance"] > 0:
        w["boosts"]["insurance"] -= 1
        refund = total // 2
    w["balance"] += payout + refund
    color = "green" if n == 0 else ("red" if n in REDS else "black")
    add_history(w, "roulette", total, payout + refund, f"{n} {color}")
    w["roulette_last"] = ([n] + w.get("roulette_last", []))[:12]
    mission_event(w, "roulette_spin")
    if any(b["type"] == "number" and b.get("value") == n for b in bets):
        mission_event(w, "roulette_straight")
    return {"number": n, "color": color, "payout": payout, "total": total, "refund": refund}

# ---------- Blackjack (6 jeux, croupier reste sur 17, BJ payé 3:2) ----------
def new_shoe():
    shoe = [(r, s) for _ in range(6) for s in "SHDC" for r in
            ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"]]
    rng.shuffle(shoe)
    return shoe

def total(cards):
    t, aces = 0, 0
    for r, _ in cards:
        if r == "A":
            t, aces = t + 11, aces + 1
        elif r in "JQK" or r == "10":
            t += 10
        else:
            t += int(r)
    while t > 21 and aces:
        t, aces = t - 10, aces - 1
    return t

def card_value(rank):
    return 10 if rank in ("10", "J", "Q", "K") else 11 if rank == "A" else int(rank)

def bj_upgrade(h):
    # mains enregistrées avant la séparation des paires
    if h and "player" in h:
        h["hands"] = [{"cards": h.pop("player"), "bet": h.pop("bet"), "doubled": h.pop("doubled", False), "done": False}]
        h["active"] = 0
    return h

def can_split(h):
    hd = h["hands"]
    return (len(hd) == 1 and len(hd[0]["cards"]) == 2
            and card_value(hd[0]["cards"][0][0]) == card_value(hd[0]["cards"][1][0]))

def bj_view(h, reveal=False):
    d = h["dealer"] if reveal else [h["dealer"][0], ("?", "?")]
    act = h["hands"][min(h["active"], len(h["hands"]) - 1)]
    return {"player": act["cards"], "player_total": total(act["cards"]),
            "hands": [{"cards": x["cards"], "total": total(x["cards"]), "bet": x["bet"],
                       "outcome": x.get("outcome")} for x in h["hands"]],
            "active": h["active"], "dealer": d,
            "dealer_total": total(h["dealer"]) if reveal else total(h["dealer"][:1]),
            "bet": sum(x["bet"] for x in h["hands"]),
            "can_double": len(act["cards"]) == 2, "can_split": can_split(h),
            "can_insure": bool(h.get("offer")), "insured": h.get("insured", 0), "done": False}

def bj_finish(w, h, forced=None):
    hands = h["hands"]
    if forced is None and any(total(x["cards"]) <= 21 for x in hands):
        while total(h["dealer"]) < 17:
            h["dealer"].append(h["shoe"].pop())
    d = total(h["dealer"])
    payout = 0
    for x in hands:
        p = total(x["cards"])
        if forced:
            outcome = forced
        elif p > 21:
            outcome = "bust"
        elif d > 21 or p > d:
            outcome = "win"
        elif p == d:
            outcome = "push"
        else:
            outcome = "lose"
        x["outcome"] = outcome
        bet = x["bet"]
        pay = {"blackjack": bet * 5 // 2, "win": bet * 2, "push": bet}.get(outcome, 0)
        payout += pay
        add_history(w, "blackjack", bet, pay, f"{p} vs {d}")
        if outcome in ("win", "blackjack"):
            mission_event(w, "bj_win")
            if x.get("doubled"):
                mission_event(w, "bj_double_win")
        if outcome == "blackjack":
            mission_event(w, "bj_natural")
    w["balance"] += payout
    w["bj_hand"] = None
    view = bj_view(h, reveal=True)
    outcomes = [x["outcome"] for x in hands]
    overall = outcomes[0] if len(set(outcomes)) == 1 else ("win" if payout > view["bet"] else "push" if payout == view["bet"] else "lose")
    view.update(done=True, outcome=overall, payout=payout)
    return view

def bj_next(w, h):
    """Passe à la main suivante ; quand toutes sont jouées, le croupier joue."""
    while h["active"] < len(h["hands"]) and h["hands"][h["active"]]["done"]:
        h["active"] += 1
    if h["active"] >= len(h["hands"]):
        return bj_finish(w, h)
    return bj_view(h)

def play_blackjack(w, body):
    action = body.get("action")
    h = bj_upgrade(w.get("bj_hand"))
    if action == "state":
        return bj_view(h) if h else {"idle": True}
    if action == "deal":
        if h:
            raise BetError("Une main est déjà en cours")
        bet = body.get("bet")
        stake(w, bet)
        shoe = new_shoe()[:40]
        player = [shoe.pop(), shoe.pop()]
        h = {"shoe": shoe, "hands": [{"cards": player, "bet": bet, "doubled": False, "done": False}],
             "active": 0, "dealer": [shoe.pop(), shoe.pop()]}
        w["bj_hand"] = h
        pbj, dbj = total(player) == 21, total(h["dealer"]) == 21
        if h["dealer"][0][0] == "A" and not pbj:
            # As visible : le croupier propose l'assurance avant de regarder sa carte cachée
            h["offer"] = True
            return bj_view(h)
        if pbj or dbj:
            return bj_finish(w, h, "push" if pbj and dbj else ("blackjack" if pbj else "lose"))
        return bj_view(h)
    if not h:
        raise BetError("Aucune main en cours")
    if action in ("insure", "decline") and not h.get("offer"):
        raise BetError("Pas d'assurance proposée")
    if h.get("offer"):
        h["offer"] = False
        if action == "insure":
            h["insured"] = h["hands"][0]["bet"] // 2
            stake(w, h["insured"])
        if total(h["dealer"]) == 21:
            # l'assurance paie 2 pour 1 : mise d'assurance rendue plus deux fois sa valeur
            w["balance"] += h.get("insured", 0) * 3
            return bj_finish(w, h, "lose")
        if action in ("insure", "decline"):
            return bj_view(h)
    hand = h["hands"][h["active"]]
    if action == "hit":
        hand["cards"].append(h["shoe"].pop())
        if total(hand["cards"]) >= 21:
            hand["done"] = True
        return bj_next(w, h)
    if action == "stand":
        hand["done"] = True
        return bj_next(w, h)
    if action == "double":
        if len(hand["cards"]) != 2:
            raise BetError("Doubler seulement sur deux cartes")
        stake(w, hand["bet"])
        hand["bet"] *= 2
        hand["doubled"] = True
        hand["cards"].append(h["shoe"].pop())
        hand["done"] = True
        return bj_next(w, h)
    if action == "split":
        if not can_split(h):
            raise BetError("Séparer seulement une paire")
        stake(w, hand["bet"])
        a, b = hand["cards"]
        aces = a[0] == "A"
        h["hands"] = [{"cards": [c, h["shoe"].pop()], "bet": hand["bet"], "doubled": False, "done": aces}
                      for c in (a, b)]
        return bj_next(w, h)
    raise BetError("Action inconnue")

# ---------- Mines (grille 5×5, avantage de la Maison 3 %) ----------
MINES_CELLS = 25
MINES_EDGE = 0.97

def mines_mult(safe, mines):
    m = 1.0
    for i in range(safe):
        m *= (MINES_CELLS - i) / (MINES_CELLS - mines - i)
    return MINES_EDGE * m if safe else 1.0

def mines_view(g, **extra):
    k = len(g["revealed"])
    return {"bet": g["bet"], "mines_count": len(g["mines"]), "revealed": g["revealed"],
            "multiplier": round(mines_mult(k, len(g["mines"])), 4),
            "next_multiplier": round(mines_mult(k + 1, len(g["mines"])), 4) if k + 1 <= MINES_CELLS - len(g["mines"]) else None,
            "cashout": int(g["bet"] * mines_mult(k, len(g["mines"]))), "done": False} | extra

def mines_end(w, g, payout, **extra):
    w["balance"] += payout
    add_history(w, "mines", g["bet"], payout, f"{len(g['revealed'])} cases, {len(g['mines'])} mines")
    if payout > g["bet"]:
        mission_event(w, "mines_cash")
    w["mines_game"] = None
    return mines_view(g, done=True, payout=payout, mines=g["mines"], **extra)

def play_mines(w, body):
    action = body.get("action")
    g = w.get("mines_game")
    if action == "state":
        return mines_view(g) if g else {"idle": True}
    if action == "start":
        if g:
            raise BetError("Une partie est déjà en cours")
        n = body.get("mines")
        if not isinstance(n, int) or isinstance(n, bool) or not 1 <= n <= 24:
            raise BetError("Entre 1 et 24 mines")
        bet = body.get("bet")
        stake(w, bet)
        g = {"bet": bet, "mines": sorted(rng.sample(range(MINES_CELLS), n)), "revealed": []}
        w["mines_game"] = g
        return mines_view(g)
    if not g:
        raise BetError("Aucune partie en cours")
    if action == "reveal":
        i = body.get("index")
        if not isinstance(i, int) or isinstance(i, bool) or not 0 <= i < MINES_CELLS:
            raise BetError("Case invalide")
        if i in g["revealed"]:
            raise BetError("Case déjà retournée")
        if i in g["mines"]:
            return mines_end(w, g, 0, safe=False, hit=i)
        g["revealed"].append(i)
        if len(g["revealed"]) == MINES_CELLS - len(g["mines"]):
            return mines_end(w, g, int(g["bet"] * mines_mult(len(g["revealed"]), len(g["mines"]))), safe=True)
        return mines_view(g, safe=True)
    if action == "cashout":
        return mines_end(w, g, int(g["bet"] * mines_mult(len(g["revealed"]), len(g["mines"]))))
    raise BetError("Action inconnue")

# ---------- Crash (le multiplicateur grimpe jusqu'à un point tiré d'avance, avantage 3 %) ----------
CRASH_SPEED = 0.12      # ×2 vers 5,8 s, ×10 vers 19 s

def now():
    return time.time()

def crash_point(u):
    return max(1.0, math.floor(round(0.97 / (1 - u) * 100, 6)) / 100)

def crash_mult(elapsed):
    return math.floor(math.exp(CRASH_SPEED * max(0.0, elapsed)) * 100) / 100

def crash_end(w, g, payout, cashed_at=None):
    w["balance"] += payout
    add_history(w, "crash", g["bet"], payout, f"crash ×{g['crash']}")
    if cashed_at and cashed_at >= 2:
        mission_event(w, "crash_x2")
    w["crash_game"] = None
    w["crash_last"] = ([g["crash"]] + w.get("crash_last", []))[:12]
    return {"done": True, "bet": g["bet"], "payout": payout, "crash": g["crash"], "cashed_at": cashed_at}

def crash_resolve(w, g):
    m = crash_mult(now() - g["t0"])
    auto = g.get("auto")
    if auto and auto <= g["crash"] and m >= auto:
        return crash_end(w, g, int(g["bet"] * auto), auto)
    if m >= g["crash"]:
        return crash_end(w, g, 0)
    return None

def play_crash(w, body):
    action = body.get("action")
    g = w.get("crash_game")
    if action == "start":
        if g:
            raise BetError("Une partie est déjà en cours")
        auto = body.get("auto")
        if auto is not None and (isinstance(auto, bool) or not isinstance(auto, (int, float)) or not 1.01 <= auto <= 1000):
            raise BetError("Encaissement automatique entre ×1,01 et ×1000")
        bet = body.get("bet")
        stake(w, bet)
        g = {"bet": bet, "crash": crash_point(rng.random()), "t0": now(), "auto": auto}
        w["crash_game"] = g
        return {"done": False, "bet": bet, "elapsed": 0.0, "multiplier": 1.0, "auto": auto}
    if not g:
        if action == "state":
            return {"idle": True}
        raise BetError("Aucune partie en cours")
    ended = crash_resolve(w, g)
    if ended:
        return ended
    elapsed = now() - g["t0"]
    if action == "state":
        return {"done": False, "bet": g["bet"], "elapsed": round(elapsed, 3), "multiplier": crash_mult(elapsed), "auto": g.get("auto")}
    if action == "cashout":
        m = crash_mult(elapsed)
        return crash_end(w, g, int(g["bet"] * m), m)
    raise BetError("Action inconnue")

# ---------- Vidéo poker, Jacks or Better 9/6 (retour environ 99,5 %) ----------
POKER_PAY = {"royal": 800, "straight_flush": 50, "four": 25, "full": 9, "flush": 6,
             "straight": 4, "three": 3, "two_pair": 2, "jacks": 1}
POKER_NAMES = {"royal": "Quinte flush royale", "straight_flush": "Quinte flush", "four": "Carré",
               "full": "Full", "flush": "Couleur", "straight": "Quinte", "three": "Brelan",
               "two_pair": "Deux paires", "jacks": "Valets ou mieux"}
POKER_VALUES = {"J": 11, "Q": 12, "K": 13, "A": 14}

def poker_deck():
    deck = [(r, s) for s in "SHDC" for r in ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"]]
    rng.shuffle(deck)
    return deck

def poker_rank(cards):
    vals = sorted(POKER_VALUES.get(r) or int(r) for r, _ in cards)
    counts = sorted(((vals.count(v), v) for v in set(vals)), reverse=True)
    shape = [c for c, _ in counts]
    flush = len({s for _, s in cards}) == 1
    straight = len(set(vals)) == 5 and (vals[4] - vals[0] == 4 or vals == [2, 3, 4, 5, 14])
    if straight and flush:
        key = "royal" if vals[0] == 10 else "straight_flush"
    elif shape == [4, 1]:
        key = "four"
    elif shape == [3, 2]:
        key = "full"
    elif flush:
        key = "flush"
    elif straight:
        key = "straight"
    elif shape == [3, 1, 1]:
        key = "three"
    elif shape == [2, 2, 1]:
        key = "two_pair"
    elif shape == [2, 1, 1, 1] and counts[0][1] >= 11:
        key = "jacks"
    else:
        key = None
    return key, POKER_NAMES.get(key, "")

def poker_view(g, **extra):
    key, name = poker_rank(g["cards"])
    return {"cards": g["cards"], "bet": g["bet"], "rank": key, "rank_name": name, "done": False} | extra

def play_poker(w, body):
    action = body.get("action")
    g = w.get("poker_game")
    if action == "state":
        return poker_view(g) if g else {"idle": True}
    if action == "deal":
        if g:
            raise BetError("Une main est déjà en cours")
        bet = body.get("bet")
        stake(w, bet)
        deck = poker_deck()
        g = {"bet": bet, "cards": [deck.pop() for _ in range(5)], "deck": deck[-5:]}
        w["poker_game"] = g
        return poker_view(g)
    if not g:
        raise BetError("Aucune main en cours")
    if action == "draw":
        hold = body.get("hold")
        if (not isinstance(hold, list) or len(set(hold)) != len(hold)
                or any(isinstance(i, bool) or not isinstance(i, int) or not 0 <= i < 5 for i in hold)):
            raise BetError("Cartes gardées invalides")
        g["cards"] = [c if i in hold else g["deck"].pop() for i, c in enumerate(g["cards"])]
        key, name = poker_rank(g["cards"])
        payout = g["bet"] * POKER_PAY.get(key, 0)
        w["balance"] += payout
        add_history(w, "poker", g["bet"], payout, name or "rien")
        if key in ("full", "four", "straight_flush", "royal", "flush", "straight"):
            mission_event(w, "poker_big")
        w["poker_game"] = None
        return poker_view(g, done=True, payout=payout)
    raise BetError("Action inconnue")

GAMES = {"slots": play_slots, "roulette": play_roulette, "blackjack": play_blackjack, "mines": play_mines,
         "crash": play_crash, "poker": play_poker}

# ---------- La Maison : boutique, coffres, missions ----------
CATALOG = [
    # boosts
    {"id": "free10", "cat": "boost", "name": "Dix tours offerts", "desc": "Dix tours de machine à 25 jetons, sans rien miser.", "price": 600, "rank": 0},
    {"id": "lucky", "cat": "boost", "name": "Porte-bonheur", "desc": "Ton prochain vrai gain à la machine est doublé.", "price": 900, "rank": 0},
    {"id": "insurance", "cat": "boost", "name": "Assurance", "desc": "Ta prochaine roulette perdue te rend la moitié de la mise.", "price": 700, "rank": 0},
    {"id": "claude2", "cat": "boost", "name": "Claude ×2", "desc": "Tes gains Claude Code doublent pendant une heure.", "price": 1500, "rank": 1},
    # thèmes : ne changent que les couleurs
    {"id": "theme:papier", "cat": "theme", "name": "Papier", "desc": "Le beige de la Maison.", "price": 0, "rank": 0},
    {"id": "theme:nuit", "cat": "theme", "name": "Nuit", "desc": "Les lumières baissent.", "price": 3000, "rank": 0},
    {"id": "theme:tapis", "cat": "theme", "name": "Tapis", "desc": "Le vert des tables privées.", "price": 8000, "rank": 1},
    {"id": "theme:bordeaux", "cat": "theme", "name": "Salon", "desc": "Le salon bordeaux des initiés.", "price": 20000, "rank": 2},
    {"id": "theme:or", "cat": "theme", "name": "Or", "desc": "Seulement dans les coffres.", "price": None, "rank": 0},
    # dos de cartes
    {"id": "back:bordeaux", "cat": "back", "name": "Bordeaux", "desc": "Le dos maison.", "price": 0, "rank": 0},
    {"id": "back:noir", "cat": "back", "name": "Noir", "desc": "Sobre, presque menaçant.", "price": 1500, "rank": 0},
    {"id": "back:rayures", "cat": "back", "name": "Rayures", "desc": "Rayures rouges de croupier.", "price": 2500, "rank": 0},
    {"id": "back:etoile", "cat": "back", "name": "Étincelle", "desc": "L'étincelle du jackpot au dos de chaque carte.", "price": 5000, "rank": 2},
    {"id": "back:or", "cat": "back", "name": "Or", "desc": "Introuvable en boutique. Seulement dans les coffres.", "price": None, "rank": 0},
]
ITEMS = {i["id"]: i for i in CATALOG}
EXCLUSIVES = ["theme:or", "back:or"]

CHESTS = {
    "maison": {"name": "Coffre de la Maison", "price": 1200, "rank": 0, "table": [
        (30, "tokens", 400, "commun"), (24, "tokens", 1000, "commun"), (10, "tokens", 2500, "rare"),
        (16, "free10", 1, "rare"), (10, "lucky", 1, "rare"), (6, "insurance", 1, "commun"),
        (3, "cosmetic", 1, "épique"), (1, "exclusive", 1, "légendaire")]},
    "noir": {"name": "Coffre noir", "price": 6000, "rank": 2, "table": [
        (30, "tokens", 2000, "commun"), (25, "tokens", 5000, "rare"), (8, "tokens", 15000, "épique"),
        (12, "claude2", 1, "rare"), (10, "free10", 3, "rare"), (10, "cosmetic", 1, "épique"),
        (5, "exclusive", 1, "légendaire")]},
}

def reward_label(kind, value, item=None):
    if kind == "tokens":
        return f"{value:,} jetons".replace(",", " ")
    if kind == "exclusive" and not item:
        return "Exclusivité Or"
    if kind == "cosmetic" and not item:
        return "Objet de collection"
    if kind in ("cosmetic", "exclusive") and item:
        return f"{'Thème' if item['cat'] == 'theme' else 'Dos'} {item['name']}"
    names = {"free10": "Dix tours offerts", "lucky": "Porte-bonheur", "insurance": "Assurance", "claude2": "Claude ×2"}
    return names[kind] + (f" ×{value}" if value > 1 else "")

def grant(w, kind, value):
    b = w["boosts"]
    if kind == "tokens":
        w["balance"] += value
    elif kind == "free10":
        b["free_spins"] += 10 * value
    elif kind == "lucky":
        b["lucky"] += value
    elif kind == "insurance":
        b["insurance"] += value
    elif kind == "claude2":
        b["claude_x2_until"] = max(b["claude_x2_until"], time.time()) + 3600 * value

def shop_buy(w, body):
    item = ITEMS.get(body.get("id"))
    if not item or item["price"] is None:
        raise BetError("Objet introuvable")
    if rank_of(w)["index"] < item["rank"]:
        raise BetError(f"Rang {RANKS[item['rank']][0]} requis")
    if item["cat"] != "boost" and item["id"] in w["owned"]:
        raise BetError("Déjà dans ta collection")
    stake(w, item["price"])
    if item["cat"] == "boost":
        grant(w, item["id"], 1)
    else:
        w["owned"].append(item["id"])
        w["equipped"][item["cat"]] = item["id"].split(":")[1]
    add_event(w, -item["price"], f"Achat · {item['name']}", "shop")
    return {"ok": True, "item": item["id"]}

def shop_equip(w, body):
    iid = body.get("id")
    if iid not in w["owned"]:
        raise BetError("Objet non possédé")
    cat, name = iid.split(":")
    w["equipped"][cat] = name
    return {"ok": True}

def shop_chest(w, body):
    kind = body.get("chest")
    chest = CHESTS.get(kind)
    if not chest:
        raise BetError("Coffre inconnu")
    if w["free_chests"].get(kind, 0) > 0:
        w["free_chests"][kind] -= 1
        paid = 0
    else:
        if rank_of(w)["index"] < chest["rank"]:
            raise BetError(f"Rang {RANKS[chest['rank']][0]} requis")
        stake(w, chest["price"])
        paid = chest["price"]
    table = chest["table"]
    weight, rkind, value, rarity = rng.choices(table, weights=[t[0] for t in table])[0]
    item = None
    if rkind == "exclusive":
        missing = [i for i in EXCLUSIVES if i not in w["owned"]]
        if missing:
            item = ITEMS[rng.choice(missing)]
        else:
            rkind, value = "tokens", 10000
    if rkind == "cosmetic":
        missing = [i["id"] for i in CATALOG if i["cat"] != "boost" and i["price"] and i["id"] not in w["owned"]]
        if missing:
            item = ITEMS[rng.choice(missing)]
        else:
            rkind, value, rarity = "tokens", 3000, "rare"
    if item:
        w["owned"].append(item["id"])
    else:
        grant(w, rkind, value)
    label = reward_label(rkind, value, item)
    add_history(w, "coffre", paid, value if rkind == "tokens" else 0, label)
    mission_event(w, "chest_open")
    # bande de défilement : lots possibles du coffre, pour l'animation
    pool = [{"label": reward_label(k, v), "rarity": r}
            for _, k, v, r in table]
    weights = [t[0] for t in table]
    return {"reward": {"label": label, "rarity": rarity, "kind": rkind, "item": item["id"] if item else None},
            "pool": pool, "weights": weights}

def missions_claim(w, body):
    ensure_missions(w)
    ms = w["missions"]
    if body.get("id") == "bonus":
        if ms["bonus_claimed"] or not all(m["claimed"] for m in ms["list"]):
            raise BetError("Bonus indisponible")
        ms["bonus_claimed"] = True
        w["free_chests"]["maison"] += 1
        return {"ok": True}
    for m in ms["list"]:
        if m["id"] == body.get("id"):
            label, target, _, reward = MISSION_POOL[m["id"]]
            if m["claimed"] or m["progress"] < target:
                raise BetError("Mission pas terminée")
            m["claimed"] = True
            w["balance"] += reward
            add_event(w, reward, f"Mission · {label}", "mission")
            return {"ok": True}
    raise BetError("Mission inconnue")

ACTIONS = {"shop/buy": shop_buy, "shop/equip": shop_equip, "shop/chest": shop_chest, "missions/claim": missions_claim}

def public_wallet(w, since=0):
    ensure_missions(w)
    missions = [{"id": m["id"], "label": MISSION_POOL[m["id"]][0], "target": MISSION_POOL[m["id"]][1],
                 "reward": MISSION_POOL[m["id"]][3], "progress": m["progress"], "claimed": m["claimed"]}
                for m in w["missions"]["list"]]
    return {k: w[k] for k in ("balance", "earned_total", "wagered_total", "won_total", "biggest_win",
                              "owned", "equipped", "boosts", "free_chests", "jackpot")} | {
        "events": [e for e in w["events"] if e["id"] > since and e.get("source", "claude") == "claude"][-15:],
        "last_event": w["event_seq"],
        "rank": rank_of(w),
        "missions": missions,
        "missions_bonus": w["missions"]["bonus_claimed"],
        "roulette_last": w.get("roulette_last", []),
        "crash_last": w.get("crash_last", []),
        "now": int(time.time()),
    }

RARITIES = ["commun", "rare", "épique", "légendaire"]

def rarity_odds(table):
    total = sum(t[0] for t in table)
    return [{"rarity": r, "pct": round(sum(t[0] for t in table if t[3] == r) * 100 / total, 1)}
            for r in RARITIES if any(t[3] == r for t in table)]

def public_shop():
    return {"catalog": CATALOG,
            "chests": {k: {"name": c["name"], "price": c["price"], "rank": c["rank"],
                           "odds": rarity_odds(c["table"])}
                       for k, c in CHESTS.items()},
            "ranks": [{"name": r[0], "at": r[1], "claude_bonus": r[2], "daily": r[3]} for r in RANKS]}

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(ROOT / "static"), **kw)

    def log_message(self, *a):
        pass

    def send_json(self, data, code=200):
        raw = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        if self.path.startswith("/api/wallet"):
            since = 0
            if "since=" in self.path:
                try:
                    since = int(self.path.split("since=")[1].split("&")[0])
                except ValueError:
                    pass
            with wallet() as w:
                return self.send_json(public_wallet(w, since))
        if self.path.startswith("/api/shop"):
            return self.send_json(public_shop())
        return super().do_GET()

    def do_POST(self):
        # refuse les requêtes d'autres sites (pages web qui viseraient 127.0.0.1)
        origin = self.headers.get("Origin")
        if origin and origin not in (f"http://127.0.0.1:{PUBLIC_PORT}", f"http://localhost:{PUBLIC_PORT}"):
            return self.send_json({"error": "Origine refusée"}, 403)
        try:
            length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(min(length, 65536)) or b"{}")
        except (ValueError, json.JSONDecodeError):
            return self.send_json({"error": "Requête invalide"}, 400)
        if not isinstance(body, dict):
            return self.send_json({"error": "Requête invalide"}, 400)
        route = self.path.removeprefix("/api/")
        handler = GAMES.get(route.removeprefix("play/")) if route.startswith("play/") else ACTIONS.get(route)
        if not handler:
            return self.send_json({"error": "Action inconnue"}, 404)
        try:
            with wallet() as w:
                result = handler(w, body)
                result["balance"] = w["balance"]
            return self.send_json(result)
        except BetError as e:
            return self.send_json({"error": str(e)}, 400)

if __name__ == "__main__":
    print(f"Prompt & Gambling sur http://{HOST}:{PORT}", flush=True)
    # en PID 1 dans un conteneur, SIGTERM est ignoré sans gestionnaire explicite
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
