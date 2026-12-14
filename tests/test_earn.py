"""Tests of the Claude Code hook, run the way Claude Code runs it (JSON on standard input)."""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Earn(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="casino-earn-")
        self.env = {**os.environ, "CASINO_DATA": self.dir}

    def hook(self, payload):
        r = subprocess.run([sys.executable, str(ROOT / "earn.py")], input=json.dumps(payload),
                           text=True, env=self.env, capture_output=True, timeout=10)
        self.assertEqual(r.returncode, 0)
        self.assertEqual(r.stdout, "")

    def wallet(self):
        return json.loads((Path(self.dir) / "wallet.json").read_text())

    def seed(self, **over):
        self.hook({"hook_event_name": "SessionStart"})
        w = self.wallet()
        w.update(over)
        (Path(self.dir) / "wallet.json").write_text(json.dumps(w))

    def test_daily_bonus_only_once(self):
        self.hook({"hook_event_name": "Stop"})
        self.hook({"hook_event_name": "Stop"})
        w = self.wallet()
        self.assertEqual(w["balance"], 1000 + 150 + 25 + 25)

    def test_tool_earns_5(self):
        self.seed(balance=0)
        self.hook({"hook_event_name": "PostToolUse", "tool_name": "Bash"})
        self.assertEqual(self.wallet()["balance"], 5)

    def test_rank_bonus(self):
        self.seed(balance=0, wagered_total=711_000)  # Platinum Cadet, rank 40: +30%
        self.hook({"hook_event_name": "Stop"})
        self.assertEqual(self.wallet()["balance"], 32)

    def test_claude_x2(self):
        self.seed(balance=0)
        w = self.wallet()
        w["boosts"]["claude_x2_until"] = time.time() + 600
        (Path(self.dir) / "wallet.json").write_text(json.dumps(w))
        self.hook({"hook_event_name": "Stop"})
        self.assertEqual(self.wallet()["balance"], 50)

    def test_broken_input_does_not_block_claude(self):
        r = subprocess.run([sys.executable, str(ROOT / "earn.py")], input="pas du json",
                           text=True, env=self.env, capture_output=True, timeout=10)
        self.assertEqual(r.returncode, 0)


if __name__ == "__main__":
    unittest.main()
