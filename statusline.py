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
    print(f"Casino {solde} jetons, {rank_of(w)['name']}")
except Exception:
    print("Casino")
