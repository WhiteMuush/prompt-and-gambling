// OpenCode plugin for Prompt Points, a team leaderboard of AI coding activity.
// Each finished reply and each tool used sends one event; the server adds the points.
// Installed by "hook.py setup", which also writes the token. Only the event type is sent:
// never your messages, your code or your files.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CONFIG = join(homedir(), ".config", "prompt-points", "config.json");
const CACHE_DIR = join(homedir(), ".cache", "prompt-points");

function send(event) {
  let c;
  try { c = JSON.parse(readFileSync(CONFIG, "utf8")); } catch { return; }
  // no waiting: reporting must never slow OpenCode down
  fetch(`${c.url}/api/earn`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "prompt-points-opencode/1", Authorization: `Bearer ${c.token}` },
    body: JSON.stringify({ event, id: crypto.randomUUID() }),
    signal: AbortSignal.timeout(4000),
  }).then(r => r.json()).then(r => {
    mkdirSync(CACHE_DIR, { recursive: true });
    writeFileSync(join(CACHE_DIR, "status.json"), JSON.stringify({ points: r.balance, rank: r.rank }));
  }).catch(() => {});
}

export const PromptPointsPlugin = async () => ({
  "tool.execute.after": async () => send("tool"),
  event: async ({ event }) => {
    if (event.type === "session.idle") send("reply");
  },
});
