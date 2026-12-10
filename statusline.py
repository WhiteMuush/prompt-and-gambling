"""Claude Code status line: casino balance, read straight from the wallet."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    sys.stdin.read()
    from wallet import WALLET, rank_of
    w = json.loads(WALLET.read_text())
    w.setdefault("wagered_total", 0)
    balance = f"{w['balance']:,}"
    print(f"🎰 \033[1m{balance}\033[0m \033[2m{rank_of(w)['name']}\033[0m")
except Exception:
    print("🎰")
