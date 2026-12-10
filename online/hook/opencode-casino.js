// OpenCode plugin: every finished reply and every tool used earns tokens at the casino.
// Installed by "python3 ~/.config/prompt-and-gambling/hook.py setup", which also writes the token.
// Only the event type is sent: never your messages, your code or your files.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CONFIG = join(homedir(), ".config", "prompt-and-gambling", "online.json");
const CACHE = join(homedir(), ".cache", "prompt-and-gambling", "online.json");

function send(event) {
  let c;
  try { c = JSON.parse(readFileSync(CONFIG, "utf8")); } catch { return; }
  // no waiting: the casino must never slow OpenCode down
  fetch(`${c.url}/api/earn`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "prompt-and-gambling-opencode/1", Authorization: `Bearer ${c.token}` },
    body: JSON.stringify({ event, id: crypto.randomUUID() }),
    signal: AbortSignal.timeout(4000),
  }).then(r => r.json()).then(r => {
    mkdirSync(join(homedir(), ".cache", "prompt-and-gambling"), { recursive: true });
    writeFileSync(CACHE, JSON.stringify({ balance: r.balance, rank: r.rank }));
  }).catch(() => {});
}

export const CasinoPlugin = async () => ({
  "tool.execute.after": async () => send("tool"),
  event: async ({ event }) => {
    if (event.type === "session.idle") send("reply");
  },
});
