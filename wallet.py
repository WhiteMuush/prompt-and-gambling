"""Portefeuille partagé entre le serveur du casino et le hook Claude Code."""
import fcntl
import json
import os
import time
from contextlib import contextmanager
from pathlib import Path

DATA = Path(os.environ.get("CASINO_DATA", Path(__file__).resolve().parent / "data"))
WALLET = DATA / "wallet.json"
LOCK = DATA / "wallet.lock"
START_BALANCE = 1000
JACKPOT_SEED = 5000

# rangs de la Maison : seuil en jetons misés, bonus sur les gains Claude, bonus du jour
RANKS = [
    ("Visiteur", 0, 0, 200),
    ("Habitué", 5_000, 10, 300),
    ("Initié", 25_000, 20, 450),
    ("Mécène", 100_000, 35, 700),
    ("Légende", 500_000, 50, 1000),
]

MISSION_POOL = {
    "spins20": ("Lance 20 fois la machine", 20, "slots_spin", 400),
    "slotwin5": ("Gagne 5 fois à la machine", 5, "slots_win", 500),
    "roul10": ("Joue 10 tours de roulette", 10, "roulette_spin", 400),
    "plein": ("Touche un numéro plein à la roulette", 1, "roulette_straight", 1500),
    "bj5": ("Gagne 5 mains de blackjack", 5, "bj_win", 600),
    "bjnat": ("Obtiens un blackjack naturel", 1, "bj_natural", 800),
    "wager5k": ("Mise 5 000 jetons au total", 5000, "wager", 700),
    "claude30": ("Termine 30 réponses avec Claude Code", 30, "claude_stop", 600),
    "chest1": ("Ouvre un coffre", 1, "chest_open", 300),
    "double": ("Double et gagne au blackjack", 1, "bj_double_win", 700),
    "minescash": ("Encaisse un gain aux Mines", 1, "mines_cash", 500),
    "crash2": ("Encaisse à ×2 ou plus au Crash", 1, "crash_x2", 600),
    "poker": ("Fais une quinte ou mieux au poker", 1, "poker_big", 900),
}

def _default():
    return {
        "balance": START_BALANCE,
        "earned_total": 0,
        "wagered_total": 0,
        "won_total": 0,
        "biggest_win": 0,
        "last_daily": "",
        "event_seq": 0,
        "events": [],
        "history": [],
        "owned": ["theme:papier", "back:bordeaux"],
        "equipped": {"theme": "papier", "back": "bordeaux"},
        "boosts": {"free_spins": 0, "lucky": 0, "insurance": 0, "claude_x2_until": 0},
        "free_chests": {"maison": 0, "noir": 0},
        "jackpot": JACKPOT_SEED,
        "missions": {"date": "", "list": [], "bonus_claimed": False},
    }

@contextmanager
def wallet():
    """Ouvre le portefeuille sous verrou exclusif et l'enregistre en sortie."""
    DATA.mkdir(parents=True, exist_ok=True)
    with open(LOCK, "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        raw = None
        try:
            raw = WALLET.read_text()
            w = json.loads(raw)
        except FileNotFoundError:
            w = _default()
        except json.JSONDecodeError:
            # on garde le fichier abîmé de côté plutôt que d'effacer le solde
            (DATA / f"wallet.corrompu-{int(time.time())}.json").write_text(raw)
            w, raw = _default(), None
        for k, v in _default().items():
            w.setdefault(k, v)
        yield w
        out = json.dumps(w, ensure_ascii=False)
        if out != raw:
            tmp = WALLET.with_suffix(".tmp")
            tmp.write_text(out)
            os.replace(tmp, WALLET)

def add_event(w, amount, label, source="claude"):
    w["event_seq"] += 1
    w["events"].append({"id": w["event_seq"], "amount": amount, "label": label,
                        "source": source, "ts": int(time.time())})
    w["events"] = w["events"][-40:]

def add_history(w, game, bet, payout, detail):
    w["history"].append({"game": game, "bet": bet, "payout": payout,
                         "detail": detail, "ts": int(time.time())})
    w["history"] = w["history"][-30:]
    before = rank_of(w)["index"]
    w["wagered_total"] += bet
    if rank_of(w)["index"] > before:
        # chaque nouveau rang offre un Coffre noir
        w["free_chests"]["noir"] = w["free_chests"].get("noir", 0) + 1
        add_event(w, 0, f"Rang {rank_of(w)['name']}", "rank")
    if bet:
        mission_event(w, "wager", bet)
    w["won_total"] += payout
    w["biggest_win"] = max(w["biggest_win"], payout - bet)


def rank_of(w):
    xp = w["wagered_total"]
    idx = max(i for i, r in enumerate(RANKS) if xp >= r[1])
    name, floor, claude_bonus, daily = RANKS[idx]
    nxt = RANKS[idx + 1] if idx + 1 < len(RANKS) else None
    progress = 1.0 if not nxt else (xp - floor) / (nxt[1] - floor)
    return {"index": idx, "name": name, "claude_bonus": claude_bonus, "daily": daily,
            "next": nxt[0] if nxt else None, "next_at": nxt[1] if nxt else None,
            "xp": xp, "progress": round(progress, 4)}

def ensure_missions(w):
    import random
    today = time.strftime("%Y-%m-%d")
    m = w["missions"]
    if m["date"] != today:
        ids = random.Random(today).sample(sorted(MISSION_POOL), 4)
        if w.get("daily_chest") != today:
            w["daily_chest"] = today
            w["free_chests"]["maison"] = w["free_chests"].get("maison", 0) + 1
        w["missions"] = {"date": today, "bonus_claimed": False,
                         "list": [{"id": i, "progress": 0, "claimed": False} for i in ids]}

def mission_event(w, event, amount=1):
    ensure_missions(w)
    for m in w["missions"]["list"]:
        label, target, ev, _ = MISSION_POOL[m["id"]]
        if ev == event and not m["claimed"]:
            m["progress"] = min(target, m["progress"] + amount)
