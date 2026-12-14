#!/usr/bin/env node
// Online casino administration.
//   node scripts/admin.mjs invite "Name"       creates an invite link (single use, 7 days)
//   node scripts/admin.mjs invite-admin "You"  same, and this player can invite from the page
//   node scripts/admin.mjs invite-group 20     one link for the whole team (20 sign-ups, 7 days)
//   node scripts/admin.mjs players             lists the players
//   node scripts/admin.mjs invites             lists the invites
//   node scripts/admin.mjs password <id>       new temporary password (forgotten password)
//   node scripts/admin.mjs balance <id> 900    sets a player's balance (logged in their ledger)
//   node scripts/admin.mjs revoke <id>         cuts all access for a player
//   node scripts/admin.mjs draw                draws the weekly pot now instead of Friday 16:00
//   node scripts/admin.mjs refresh             sends every player's rank to the leaderboard again
//   node scripts/admin.mjs reset               every account back to 0 tokens and 5 free spins
// The admin secret is read from ~/.config/prompt-and-gambling/admin.json : { "url": "...", "token": "..." }
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const file = join(homedir(), ".config", "prompt-and-gambling", "admin.json");
let cfg;
try { cfg = JSON.parse(readFileSync(file, "utf8")); } catch { console.error(`Fichier ${file} introuvable ou illisible`); process.exit(1); }

const call = async (path, body) => {
  const res = await fetch(cfg.url + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${cfg.token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) { console.error(data.error || res.status); process.exit(1); }
  return data;
};
const date = s => new Date(s * 1000).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" });

const [cmd, arg] = process.argv.slice(2);
if (cmd === "invite" || cmd === "invite-admin") {
  const r = await call("/admin/invites", { label: arg || "", admin: cmd === "invite-admin" });
  console.log(`${r.url}\nSingle use, valid until ${date(r.expires)}.`);
} else if (cmd === "invite-group") {
  const uses = Number(arg) || 20;
  const r = await call("/admin/invites", { label: `group of ${uses}`, uses });
  console.log(`${r.url}\nGroup link: ${uses} sign-ups, valid until ${date(r.expires)}.`);
} else if (cmd === "draw") {
  const r = await call("/admin/pot/draw", {});
  console.log(r.last ? `${r.last.pseudo} took ${r.last.amount} with a ${r.last.chance}% chance` : "The pot was empty");
} else if (cmd === "refresh") {
  for (const p of await call("/admin/board/refresh", {})) console.log(`${p.pseudo.padEnd(20)} ${String(p.balance).padStart(9)}  ${p.rank}`);
} else if (cmd === "board") {
  const r = await call("/admin/board");
  for (const p of r.players) console.log(`${p.pseudo.padEnd(20)} ${String(p.balance).padStart(9)}  ${p.rank}  best win ${p.biggest_win}`);
} else if (cmd === "players") {
  for (const p of await call("/admin/players")) {
    console.log(`${p.id}  ${p.pseudo.padEnd(20)} ${p.disabled ? "revoked" : "active "}  since ${date(p.created)}  AI ${p.hook ? "connected" : "no"}`);
  }
} else if (cmd === "invites") {
  for (const i of await call("/admin/invites")) {
    console.log(`${(i.label || "no name").padEnd(20)} ${i.uses_left <= 0 ? "used" : i.expires < Date.now() / 1000 ? "expired" : i.uses_left > 1 || i.used_by ? `${i.uses_left} left` : "pending"}  created ${date(i.created)}`);
  }
} else if (cmd === "password" && arg) {
  const r = await call(`/admin/players/${arg}/password`, {});
  console.log(`New password for ${r.pseudo}: ${r.password}\nThey are signed out everywhere and sign in again with this one.`);
} else if (cmd === "balance" && arg && process.argv[4] !== undefined) {
  const r = await call(`/admin/players/${arg}/balance`, { balance: Number(process.argv[4]) });
  console.log(`Balance set to ${r.balance}.`);
} else if (cmd === "revoke" && arg) {
  const r = await call(`/admin/players/${arg}/revoke`, {});
  console.log(`${r.pseudo} no longer has access to the casino.`);
} else if (cmd === "reset") {
  const r = await call("/admin/reset", {});
  for (const p of r) console.log(`${p.pseudo.padEnd(20)} ${p.balance} tokens  ${p.rank}`);
} else {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 13).join("\n").replace(/^\/\/ ?/gm, ""));
}
