#!/usr/bin/env bash
# Installe le casino dans un conteneur Podman lancé au démarrage de la session (Quadlet),
# puis branche les hooks et la barre d'état de Claude Code.
#   ./install.sh               installer ou mettre à jour
#   ./install.sh --uninstall   tout retirer (le portefeuille est gardé)
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly REPO_DIR
readonly IMAGE="localhost/prompt-and-gambling:latest"
readonly PORT="${CASINO_PORT:-7777}"
readonly DATA_DIR="${CASINO_DATA:-${XDG_DATA_HOME:-$HOME/.local/share}/prompt-and-gambling}"
readonly QUADLET_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/containers/systemd"
readonly QUADLET="$QUADLET_DIR/prompt-and-gambling.container"
readonly SETTINGS="$HOME/.claude/settings.json"

log() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf 'Erreur : %s\n' "$*" >&2; exit 1; }

check_requirements() {
    command -v podman >/dev/null || die "podman est introuvable"
    command -v python3 >/dev/null || die "python3 est introuvable (il sert aux hooks Claude Code)"
    command -v systemctl >/dev/null || die "systemd est requis pour le démarrage automatique"
}

build_image() {
    log "Construction de l'image"
    podman build --format docker --pull=missing -t "$IMAGE" -f "$REPO_DIR/Containerfile" "$REPO_DIR"
}

write_quadlet() {
    log "Service utilisateur $QUADLET"
    mkdir -p "$DATA_DIR" "$QUADLET_DIR"
    cat >"$QUADLET" <<UNIT
[Unit]
Description=Prompt & Gambling

[Container]
Image=$IMAGE
ContainerName=prompt-and-gambling
PublishPort=127.0.0.1:$PORT:7777
Environment=CASINO_PUBLIC_PORT=$PORT
# l'utilisateur de la session devient l'utilisateur casino du conteneur : le portefeuille
# reste à lui sur l'hôte, et les hooks Claude Code peuvent l'écrire
UserNS=keep-id:uid=10001,gid=10001
Volume=$DATA_DIR:/data:Z
ReadOnly=true
DropCapability=ALL
NoNewPrivileges=true
PodmanArgs=--memory=128m --cpus=0.5

[Service]
Restart=on-failure

[Install]
WantedBy=default.target
UNIT
    systemctl --user daemon-reload
    systemctl --user restart prompt-and-gambling.service
}

# Ajoute ou retire les hooks Stop/PostToolUse et la barre d'état, sans toucher au reste.
edit_settings() {
    local mode="$1"
    mkdir -p "$(dirname "$SETTINGS")"
    python3 - "$SETTINGS" "$mode" "$REPO_DIR" "$DATA_DIR" <<'PY'
import json, shlex, sys
from pathlib import Path
path, mode, repo, data = Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
s = json.loads(path.read_text()) if path.exists() and path.read_text().strip() else {}
env = f"CASINO_DATA={shlex.quote(data)}"
earn = f"{env} python3 {shlex.quote(repo + '/earn.py')}"
status = f"{env} python3 {shlex.quote(repo + '/statusline.py')}"
hooks = s.setdefault("hooks", {})
for event in ("Stop", "PostToolUse"):
    groups = [g for g in hooks.get(event, [])
              if not any("prompt-and-gambling" in h.get("command", "") or "earn.py" in h.get("command", "")
                         for h in g.get("hooks", []))]
    if mode == "install":
        groups.append({"hooks": [{"type": "command", "command": earn, "timeout": 5}]})
    if groups:
        hooks[event] = groups
    else:
        hooks.pop(event, None)
if not hooks:
    s.pop("hooks", None)
if mode == "install":
    s.setdefault("statusLine", {"type": "command", "command": status})
elif "statusline.py" in s.get("statusLine", {}).get("command", ""):
    s.pop("statusLine")
path.write_text(json.dumps(s, indent=2, ensure_ascii=False) + "\n")
PY
}

uninstall() {
    log "Désinstallation"
    systemctl --user stop prompt-and-gambling.service 2>/dev/null || true
    rm -f "$QUADLET"
    systemctl --user daemon-reload
    edit_settings uninstall
    podman rmi "$IMAGE" 2>/dev/null || true
    log "Retiré. Le portefeuille reste dans $DATA_DIR"
}

wait_ready() {
    local _
    for _ in $(seq 1 20); do
        if python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:$PORT/api/wallet', timeout=2)" 2>/dev/null; then
            return 0
        fi
        sleep 0.5
    done
    die "le casino ne répond pas, voir : journalctl --user -u prompt-and-gambling"
}

main() {
    check_requirements
    if [[ "${1:-}" == "--uninstall" ]]; then
        uninstall
        return
    fi
    build_image
    write_quadlet
    edit_settings install
    wait_ready
    log "Casino prêt sur http://127.0.0.1:$PORT"
}

main "$@"
