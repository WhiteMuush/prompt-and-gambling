#!/usr/bin/env python3
"""Relie Claude Code et OpenCode au casino en ligne.

    curl -fsSL <casino>/hook.py | python3 - setup <code>
                             s'installe, branche Claude Code et OpenCode s'ils sont présents
    python3 hook.py status   affiche ton solde (utilisé par la barre d'état)
    python3 hook.py remove   débranche tout et efface le jeton

Seul le type d'événement part vers le casino ("réponse terminée" ou "outil utilisé").
Jamais tes messages, ton code, tes fichiers ni le nom de tes projets.
"""
import json
import os
import shlex
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

URL = "__CASINO_URL__"
HOME = Path.home()
CONFIG = HOME / ".config" / "prompt-and-gambling" / "online.json"
CACHE = HOME / ".cache" / "prompt-and-gambling" / "online.json"
SETTINGS = HOME / ".claude" / "settings.json"
OPENCODE = HOME / ".config" / "opencode"
OPENCODE_PLUGIN = OPENCODE / "plugins" / "prompt-and-gambling.js"
SCRIPT = CONFIG.parent / "hook.py"
MARK = "prompt-and-gambling/hook.py"
# Cloudflare bloque l'agent par défaut « Python-urllib » (erreur 1010) : on se présente sous notre nom
UA = {"User-Agent": "prompt-and-gambling-hook/1"}


def fetch(url, timeout=10):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        return r.read()


def config():
    return json.loads(CONFIG.read_text())


def post(body, token=None, path="earn", timeout=4):
    headers = {"Content-Type": "application/json", **UA}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(f"{URL}/api/{path}", data=json.dumps(body).encode(), method="POST", headers=headers)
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
    CACHE.write_text(json.dumps({"balance": result.get("balance"), "rank": result.get("rank")}))


def hook():
    """Appelé par Claude Code. Rend la main tout de suite : l'envoi part en arrière-plan."""
    try:
        event = json.load(sys.stdin).get("hook_event_name", "")
    except Exception:
        return
    if event not in ("Stop", "PostToolUse") or not CONFIG.exists():
        return
    subprocess.Popen([sys.executable, str(SCRIPT), "send", event], start_new_session=True,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def send(event):
    try:
        remember(post({"event": event, "id": str(uuid.uuid4())}, config()["token"]))
    except Exception:
        pass


def status():
    try:
        c = json.loads(CACHE.read_text())
        solde = f"{c['balance']:,}".replace(",", " ")
        print(f"🎰 \033[1m{solde}\033[0m \033[2m{c['rank']}\033[0m")
    except Exception:
        print("🎰")


def edit_settings(install):
    s = json.loads(SETTINGS.read_text()) if SETTINGS.exists() and SETTINGS.read_text().strip() else {}
    cmd = f"python3 {shlex.quote(str(SCRIPT))}"
    hooks = s.setdefault("hooks", {})
    for event in ("Stop", "PostToolUse"):
        groups = [g for g in hooks.get(event, []) if not any(MARK in h.get("command", "") for h in g.get("hooks", []))]
        if install:
            groups.append({"hooks": [{"type": "command", "command": cmd, "timeout": 5}]})
        if groups:
            hooks[event] = groups
        else:
            hooks.pop(event, None)
    if not hooks:
        s.pop("hooks", None)
    if install and "statusLine" not in s:
        s["statusLine"] = {"type": "command", "command": f"{cmd} status"}
    elif not install and MARK in s.get("statusLine", {}).get("command", ""):
        s.pop("statusLine")
    SETTINGS.parent.mkdir(parents=True, exist_ok=True)
    SETTINGS.write_text(json.dumps(s, indent=2, ensure_ascii=False) + "\n")


def setup(code):
    try:
        me = post({"code": code}, path="setup", timeout=10)
    except Exception as e:
        sys.exit(f"Installation refusée : {e}")
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    # le script se copie à demeure : c'est cette copie que Claude Code appellera
    SCRIPT.write_bytes(fetch(f"{URL}/hook.py"))
    fd = os.open(CONFIG, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump({"url": URL, "token": me["token"]}, f)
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
        OPENCODE_PLUGIN.write_bytes(fetch(f"{URL}/opencode-casino.js"))
        done.append("OpenCode")
    if not done:
        sys.exit("Ni Claude Code ni OpenCode trouvé sur cette machine.")
    print(f"C'est bon {me['pseudo']}, ton IA est branchée sur {' et '.join(done)}.")
    print("Redémarre-la, et chaque réponse te rapportera des jetons.")


def remove():
    if SETTINGS.exists():
        edit_settings(False)
    for f in (CONFIG, CACHE, OPENCODE_PLUGIN):
        f.unlink(missing_ok=True)
    print("Débranché. Supprime aussi ce fichier si tu veux : " + str(SCRIPT))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "hook"
    if cmd == "send" and len(sys.argv) > 2:
        send(sys.argv[2])
    elif cmd == "setup":
        if len(sys.argv) < 3:
            sys.exit("Il manque le code : copie la commande complète depuis Maison, Compte.")
        setup(sys.argv[2])
    else:
        {"status": status, "remove": remove}.get(cmd, hook)()
