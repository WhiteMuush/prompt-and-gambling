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

# boosts and curses shared with the online casino (shared/items.json)
EXTRA = json.loads((Path(__file__).resolve().parent / "shared" / "items.json").read_text(encoding="utf-8"))
EFFECT_ITEMS = {i["id"]: i for i in EXTRA["boosts"] + EXTRA["curses"]}

# House ranks: 100 ranks in 10 tiers, from shared/ranks.json (name, threshold in tokens bet, bonus on AI earnings, daily bonus)
LADDER = json.loads((Path(__file__).resolve().parent / "shared" / "ranks.json").read_text(encoding="utf-8"))
RANKS = [(r["name"], r["wager"], r["claude_bonus"], r["daily"]) for r in LADDER["ranks"]]
TIERS = LADDER["tiers"]

# one theme per tier, free at its rank, never sold (same list as the online casino)
RANK_THEMES = [
    {"id": f"theme:{tid}", "cat": "theme", "name": name, "desc": desc, "price": None, "rank": 0, "unlock": unlock}
    for tid, name, unlock, desc in (
        ("minuit", "Midnight", 5, ""), ("cuivre", "Copper", 10, "Bronze tier."),
        ("tapis", "Felt", 20, "The green of the private tables."), ("velours", "Velvet", 30, ""),
        ("platine", "Platinum", 40, "Cold metal, sharp light."), ("rubis", "Ruby", 50, "Blood red, slowly glowing."),
        ("saphir", "Sapphire", 60, "The deep sea, waves of light."), ("emeraude", "Emerald", 70, "A living green aura."),
        ("diamant", "Diamond", 80, "Ice and sparkles."), ("mythe", "Mythic", 90, "A sky full of moving stars."),
        ("legende", "The House", 99, "For the one who became the casino."))
]
# what the four shop themes cost before they moved to the ladder
BOUGHT_THEMES = {"theme:minuit": 5000, "theme:tapis": 8000, "theme:cuivre": 12000, "theme:velours": 25000}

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
        "curses": {"jinx": 0, "freeze_until": 0, "cloud_until": 0},
        "effects": [],
        "shop": {"day": "", "mult": 1},
        "free_chests": {"maison": 0, "noir": 0},
        "jackpot": JACKPOT_SEED,
        "missions": {"date": "", "list": [], "bonus_claimed": False},
        "rank_themes": True,
        "rank_best": 0,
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
        legacy = "rank_themes" not in w
        if "rank_best" not in w:
            # ranks already reached before the 100-rank ladder pay nothing again
            w["rank_best"] = rank_of(w)["index"] if "wagered_total" in w else 0
        for k, v in _default().items():
            w.setdefault(k, v)
        _night_is_free(w)
        if legacy:
            _refund_bought_themes(w)
        unlock_themes(w, announce=False)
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


def _refund_bought_themes(w):
    # themes moved from the shop to the rank ladder: whoever bought one keeps it and gets the price back, once
    names = {t["id"]: t["name"] for t in RANK_THEMES}
    for iid, price in BOUGHT_THEMES.items():
        if iid in w["owned"]:
            w["balance"] += price
            add_event(w, price, f"{names[iid]} theme refunded: it comes with your rank now", "shop")
    w["rank_themes"] = True

def rank_rewards(w, now):
    """Each rank reached for the first time gives a House chest, the first rank of each tier a Black chest too."""
    for r in range(w.get("rank_best", 0) + 1, now + 1):
        w["free_chests"]["maison"] = w["free_chests"].get("maison", 0) + 1
        if r % 10 == 0:
            w["free_chests"]["noir"] = w["free_chests"].get("noir", 0) + 1
    w["rank_best"] = max(w.get("rank_best", 0), now)

def unlock_themes(w, announce=True):
    """Gives every theme the current rank has reached."""
    idx = rank_of(w)["index"]
    for t in RANK_THEMES:
        if t["unlock"] <= idx and t["id"] not in w["owned"]:
            w["owned"].append(t["id"])
            if announce:
                add_event(w, 0, f"Theme unlocked, {t['name']}", "rank")


def add_event(w, amount, label, source="claude"):
    w["event_seq"] += 1
    w["events"].append({"id": w["event_seq"], "amount": amount, "label": label,
                        "source": source, "ts": int(time.time())})
    w["events"] = w["events"][-40:]

# Shop that scales to your own wealth, snapshot once a day
def wealth_tier(bal):
    if bal < 500:
        return 0.5
    if bal < 2000:
        return 0.75
    if bal < 120000:
        return 1
    if bal < 500000:
        return 1.3
    if bal < 2000000:
        return 1.6
    return 2

def price_mult(w):
    day = time.strftime("%Y-%m-%d")
    shop = w.get("shop") or {}
    if shop.get("day") != day:
        w["shop"] = {"day": day, "mult": wealth_tier(max(0, w["balance"]))}
    return w["shop"]["mult"]

def scaled_price(w, price):
    if not price:
        return price
    return max(50, round(price * price_mult(w) / 50) * 50)

def live_effects(w):
    t = time.time()
    w["effects"] = [e for e in w.get("effects", []) if e.get("n", 1) > 0 and (not e.get("until") or e["until"] > t)]
    return w["effects"]

def add_effect(w, item, by=None):
    e, now = item["effect"], time.time()
    if e.get("secs"):
        same = next((x for x in live_effects(w) if x["id"] == item["id"]), None)
        if same:
            same["until"] = max(same["until"], now) + e["secs"]
            return
    x = {"id": item["id"], "t": e["t"]}
    for k in ("g", "pct", "cap", "n", "max", "fx"):
        if k in e:
            x[k] = e[k]
    if e.get("secs"):
        x["until"] = now + e["secs"]
    if by:
        x["by"] = by
    w["effects"].append(x)

def settle(w, game, bet, payout):
    """Once per finished round: boosts add to a win or soften a loss, curses shave a win."""
    fx = [e for e in live_effects(w) if e.get("g") in ("*", game) and e.get("n", 0) > 0]
    delta, used = 0, []
    if payout > bet:
        profit = payout - bet
        for e in fx:
            if e["t"] in ("win", "cut"):
                delta += min(e["cap"], profit * e["pct"] // 100) if e["t"] == "win" else -(profit * e["pct"] // 100)
                e["n"] -= 1
                used.append(EFFECT_ITEMS[e["id"]]["name"])
        delta = max(delta, -profit)
    elif payout < bet:
        for e in fx:
            if e["t"] == "refund":
                delta += min(e["cap"], (bet - payout) * e["pct"] // 100)
                e["n"] -= 1
                used.append(EFFECT_ITEMS[e["id"]]["name"])
        delta = min(delta, bet - payout)
    if not used:
        return 0
    w["balance"] += delta
    prev = w.get("_fx") or {"delta": 0, "used": []}
    w["_fx"] = {"delta": prev["delta"] + delta, "used": list(dict.fromkeys(prev["used"] + used))}
    return delta

def add_history(w, game, bet, payout, detail):
    payout += settle(w, game, bet, payout)
    w["history"].append({"game": game, "bet": bet, "payout": payout,
                         "detail": detail, "ts": int(time.time())})
    w["history"] = w["history"][-30:]
    before = rank_of(w)["index"]
    w["wagered_total"] += bet
    now = rank_of(w)["index"]
    if now > before:
        add_event(w, 0, f"Rank {rank_of(w)['name']}", "rank")
        unlock_themes(w)
    rank_rewards(w, now)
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
    return {"index": idx, "name": name, "tier": idx // 10, "claude_bonus": claude_bonus, "daily": daily,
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
