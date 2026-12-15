"""The online hook skips the events the server would not pay: each request counts against the free plan."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Server(BaseHTTPRequestHandler):
    events = []

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Server.events.append(body["event"])
        out = json.dumps({"gained": 2, "balance": 10, "rank": "Rookie"}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(out)

    def log_message(self, *args):
        pass


class HookGap(unittest.TestCase):
    def setUp(self):
        Server.events = []
        self.httpd = HTTPServer(("127.0.0.1", 0), Server)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.home = tempfile.mkdtemp(prefix="casino-hook-")
        conf = Path(self.home) / ".config" / "prompt-points"
        conf.mkdir(parents=True)
        shutil.copy(ROOT / "online" / "hook" / "points_hook.py", conf / "hook.py")
        url = f"http://127.0.0.1:{self.httpd.server_port}"
        (conf / "config.json").write_text(json.dumps({"url": url, "token": "t"}))
        self.env = {**os.environ, "HOME": self.home}

    def tearDown(self):
        self.httpd.shutdown()
        shutil.rmtree(self.home, ignore_errors=True)

    def hook(self, event):
        script = Path(self.home) / ".config" / "prompt-points" / "hook.py"
        r = subprocess.run([sys.executable, str(script)], input=json.dumps({"hook_event_name": event}),
                           text=True, env=self.env, capture_output=True, timeout=10)
        self.assertEqual(r.returncode, 0, r.stderr)

    def sent(self, n):
        # sending happens in a background process
        for _ in range(50):
            if len(Server.events) >= n:
                break
            time.sleep(0.1)
        time.sleep(0.3)
        return list(Server.events)

    def test_events_inside_the_reward_gap_are_not_sent(self):
        self.hook("PostToolUse")
        self.assertEqual(self.sent(1), ["PostToolUse"])
        for _ in range(3):
            self.hook("PostToolUse")
        self.assertEqual(self.sent(2), ["PostToolUse"])

    def test_each_event_type_has_its_own_gap(self):
        self.hook("PostToolUse")
        self.sent(1)
        self.hook("Stop")
        self.assertEqual(self.sent(2), ["PostToolUse", "Stop"])

    def test_sent_again_once_the_gap_is_over(self):
        self.hook("PostToolUse")
        self.sent(1)
        sent = Path(self.home) / ".cache" / "prompt-points" / "sent.json"
        sent.write_text(json.dumps({"PostToolUse": time.time() - 31}))
        self.hook("PostToolUse")
        self.assertEqual(self.sent(2), ["PostToolUse", "PostToolUse"])


if __name__ == "__main__":
    unittest.main()
