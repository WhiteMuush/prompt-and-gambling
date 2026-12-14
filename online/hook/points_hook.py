#!/usr/bin/env python3
"""Prompt Points: a team leaderboard of AI coding activity.

Each Claude Code hook sends one small event to the team server, and the server adds points:
    reply finished (Stop)  +25 points
    tool used (PostToolUse) +5 points
Only the event type is sent. Never your messages, your code, your files or your project names.

    curl -fsSL <server>/hook.py | python3 - setup <code>
                             installs itself, connects Claude Code and OpenCode if present
    python3 hook.py status   shows your points (used by the status line)
    python3 hook.py remove   disconnects everything and deletes the token
"""
import json
import os
import shlex
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

URL = "__SERVER_URL__"
HOME = Path.home()
CONFIG = HOME / ".config" / "prompt-points" / "config.json"
CACHE = HOME / ".cache" / "prompt-points" / "status.json"
SENT = CACHE.parent / "sent.json"
# seconds between two paid events of a type, same as REWARDS in src/casino.js:
# the server pays nothing inside these gaps, and every request counts against the free plan
GAPS = {"Stop": 60, "PostToolUse": 30}
SETTINGS = HOME / ".claude" / "settings.json"
OPENCODE = HOME / ".config" / "opencode"
OPENCODE_PLUGIN = OPENCODE / "plugins" / "prompt-points.js"
SCRIPT = CONFIG.parent / "hook.py"
# Cloudflare blocks the default "Python-urllib" agent (error 1010): we introduce ourselves by name
UA = {"User-Agent": "prompt-points-hook/1"}


def ours(command):
    """A hook or status line installed by this script, this version or an earlier one."""
    return "/.config/prompt-" in command and "/hook.py" in command


def fetch(url, timeout=10):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        return r.read()


def config():
    return json.loads(CONFIG.read_text())


def post(body, token=None, path="earn", timeout=4, url=None):
    headers = {"Content-Type": "application/json", **UA}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(f"{url or config()['url']}/api/{path}", data=json.dumps(body).encode(),
                                 method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        try:
            raise RuntimeError(json.loads(e.read()).get("error", str(e))) from None
        except ValueError:
            raise RuntimeError(str(e)) from None


def remember(result):
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps({"points": result.get("balance"), "rank": result.get("rank")}))


def last_sent():
    try:
        return json.loads(SENT.read_text())
    except Exception:
        return {}


def hook():
    """Called by Claude Code. Returns at once: sending happens in the background."""
    try:
        event = json.load(sys.stdin).get("hook_event_name", "")
    except Exception:
        return
    if event not in GAPS or not CONFIG.exists():
        return
    if time.time() - last_sent().get(event, 0) < GAPS[event]:
        return
    subprocess.Popen([sys.executable, str(SCRIPT), "send", event], start_new_session=True,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def send(event):
    try:
        remember(post({"event": event, "id": str(uuid.uuid4())}, config()["token"]))
        SENT.write_text(json.dumps({**last_sent(), event: time.time()}))
    except Exception:
        pass


def status():
    try:
        c = json.loads(CACHE.read_text())
        print(f"⚡ \033[1m{c['points']:,}\033[0m \033[2m{c['rank']}\033[0m")
    except Exception:
        print("⚡")


def edit_settings(install):
    s = json.loads(SETTINGS.read_text()) if SETTINGS.exists() and SETTINGS.read_text().strip() else {}
    cmd = f"python3 {shlex.quote(str(SCRIPT))}"
    hooks = s.setdefault("hooks", {})
    for event in ("Stop", "PostToolUse"):
        groups = [g for g in hooks.get(event, []) if not any(ours(h.get("command", "")) for h in g.get("hooks", []))]
        if install:
            groups.append({"hooks": [{"type": "command", "command": cmd, "timeout": 5}]})
        if groups:
            hooks[event] = groups
        else:
            hooks.pop(event, None)
    if not hooks:
        s.pop("hooks", None)
    line = s.get("statusLine", {}).get("command", "")
    if install and ("statusLine" not in s or "hook.py" in line):
        s["statusLine"] = {"type": "command", "command": f"{cmd} status"}
    elif not install and ours(line):
        s.pop("statusLine")
    SETTINGS.parent.mkdir(parents=True, exist_ok=True)
    SETTINGS.write_text(json.dumps(s, indent=2, ensure_ascii=False) + "\n")


def clean_older_install():
    """Earlier versions lived in ~/.config/prompt-and-*/: remove their hook files (never other files)."""
    for d in (HOME / ".config").glob("prompt-and-*"):
        for name in ("hook.py", "online.json"):
            (d / name).unlink(missing_ok=True)
    for f in (HOME / ".cache").glob("prompt-and-*/online.json"):
        f.unlink(missing_ok=True)
    for f in (OPENCODE / "plugins").glob("prompt-and-*.js"):
        f.unlink(missing_ok=True)


def setup(code):
    try:
        me = post({"code": code}, path="setup", timeout=10, url=URL)
    except Exception as e:
        sys.exit(f"Setup refused: {e}")
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    # the script copies itself in place: this copy is what Claude Code will call
    SCRIPT.write_bytes(fetch(f"{URL}/hook.py").replace(URL.encode(), b"__SERVER" + b"_URL__"))
    fd = os.open(CONFIG, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump({"url": URL, "token": me["token"]}, f)
    clean_older_install()
    try:
        remember(post({"check": True}, me["token"]))
    except Exception:
        pass
    done = []
    if (HOME / ".claude").exists() or shutil.which("claude"):
        edit_settings(True)
        done.append("Claude Code")
    if OPENCODE.exists() or shutil.which("opencode"):
        OPENCODE_PLUGIN.parent.mkdir(parents=True, exist_ok=True)
        OPENCODE_PLUGIN.write_bytes(fetch(f"{URL}/opencode-plugin.js"))
        done.append("OpenCode")
    if not done:
        sys.exit("Neither Claude Code nor OpenCode found on this machine.")
    print(f"All set {me['pseudo']}: {' and '.join(done)} now {'reports' if len(done) == 1 else 'report'} activity to your team leaderboard.")
    print("Restart it, and each reply earns you points.")


def remove():
    if SETTINGS.exists():
        edit_settings(False)
    for f in (CONFIG, CACHE, OPENCODE_PLUGIN):
        f.unlink(missing_ok=True)
    print("Disconnected. You can also delete this file: " + str(SCRIPT))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "hook"
    if cmd == "send" and len(sys.argv) > 2:
        send(sys.argv[2])
    elif cmd == "setup":
        if len(sys.argv) < 3:
            sys.exit("The code is missing: copy the full command from your Account page.")
        setup(sys.argv[2])
    else:
        {"status": status, "remove": remove}.get(cmd, hook)()
