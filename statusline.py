"""Barre d'état Claude Code : solde du casino, lu directement dans le portefeuille."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    sys.stdin.read()
    from wallet import WALLET, rank_of
    w = json.loads(WALLET.read_text())
    w.setdefault("wagered_total", 0)
    solde = f"{w['balance']:,}".replace(",", " ")
    print(f"🎰 \033[1m{solde}\033[0m \033[2m{rank_of(w)['name']}\033[0m")
except Exception:
    print("🎰")
