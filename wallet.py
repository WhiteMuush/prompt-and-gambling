"""Wallet shared between the casino server and the Claude Code hook."""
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

# House ranks: threshold in tokens bet, bonus on AI earnings, daily bonus
RANKS = [
    ("Visitor", 0, 0, 200),
    ("Regular", 5_000, 10, 300),
    ("Insider", 25_000, 20, 450),
    ("Patron", 100_000, 35, 700),
    ("Legend", 500_000, 50, 1000),
]

MISSION_POOL = {
    "spins20": ("Spin the slots 20 times", 20, "slots_spin", 400),
    "slotwin5": ("Win 5 times on the slots", 5, "slots_win", 500),
    "roul10": ("Play 10 roulette spins", 10, "roulette_spin", 400),
    "plein": ("Hit a straight number at roulette", 1, "roulette_straight", 1500),
    "bj5": ("Win 5 blackjack hands", 5, "bj_win", 600),
    "bjnat": ("Get a natural blackjack", 1, "bj_natural", 800),
    "wager5k": ("Bet 5,000 tokens in total", 5000, "wager", 700),
    "claude30": ("Finish 30 replies with Claude Code", 30, "claude_stop", 600),
    "chest1": ("Open a chest", 1, "chest_open", 300),
    "double": ("Double down and win at blackjack", 1, "bj_double_win", 700),
    "minescash": ("Cash out a win at Mines", 1, "mines_cash", 500),
    "crash2": ("Cash out at ×2 or more in Crash", 1, "crash_x2", 600),
    "poker": ("Make a straight or better at poker", 1, "poker_big", 900),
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
    """Opens the wallet under an exclusive lock and saves it on exit."""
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
            # keep the damaged file aside rather than wiping the balance
            (DATA / f"wallet.corrupt-{int(time.time())}.json").write_text(raw)
            w, raw = _default(), None
        for k, v in _default().items():
            w.setdefault(k, v)
        _night_is_free(w)
        yield w
        out = json.dumps(w, ensure_ascii=False)
        if out != raw:
            tmp = WALLET.with_suffix(".tmp")
            tmp.write_text(out)
            os.replace(tmp, WALLET)

def _night_is_free(w):
    # Lounge and Night became the free light and dark modes: whoever bought them gets the price back
    for iid, price, name in (("theme:nuit", 3000, "Night"), ("theme:bordeaux", 20000, "Lounge")):
        if iid in w["owned"]:
            w["owned"].remove(iid)
            w["balance"] += price
            add_event(w, price, f"{name} theme refunded: it is free now", "shop")
    if w["equipped"].get("theme") in ("nuit", "bordeaux"):
        w["equipped"]["theme"] = "papier"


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
        # each new rank gives a Black chest
        w["free_chests"]["noir"] = w["free_chests"].get("noir", 0) + 1
        add_event(w, 0, f"Rank {rank_of(w)['name']}", "rank")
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
