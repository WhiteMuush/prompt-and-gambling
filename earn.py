"""Claude Code hook: credits tokens for every activity. Must never block Claude."""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

REWARDS = {
    "Stop": (25, "Reply finished"),
    "PostToolUse": (5, "Tool used"),
}

def main():
    try:
        payload = json.load(sys.stdin)
    except Exception:
        payload = {}
    event = payload.get("hook_event_name") or (sys.argv[1] if len(sys.argv) > 1 else "")
    from wallet import wallet, add_event, rank_of, mission_event
    with wallet() as w:
        rank = rank_of(w)
        today = time.strftime("%Y-%m-%d")
        if w["last_daily"] != today:
            w["last_daily"] = today
            w["balance"] += rank["daily"]
            w["earned_total"] += rank["daily"]
            add_event(w, rank["daily"], f"Daily bonus, {rank['name']}")
        if event in REWARDS:
            amount, label = REWARDS[event]
            if event == "PostToolUse" and payload.get("tool_name"):
                label = f"Tool {payload['tool_name'].split('__')[-1]}"
            amount = amount * (100 + rank["claude_bonus"]) // 100
            if w.get("curses", {}).get("freeze_until", 0) > time.time():
                amount = 0
            from wallet import live_effects
            ai_pct = sum(e["pct"] for e in live_effects(w) if e["t"] == "ai")
            amount = max(0, amount * (100 + ai_pct) // 100)
            if w["boosts"].get("claude_x2_until", 0) > time.time():
                amount *= 2
                label += " · ×2"
            if event == "Stop":
                mission_event(w, "claude_stop")
            if amount:
                w["balance"] += amount
                w["earned_total"] += amount
                add_event(w, amount, label)

if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass
    sys.exit(0)
