#!/usr/bin/env node
// Administration du casino en ligne.
//   node scripts/admin.mjs invite "Prénom"     crée un lien d'invitation (un seul usage, 7 jours)
//   node scripts/admin.mjs invite-admin "Toi"  idem, et ce joueur pourra inviter depuis la page
//   node scripts/admin.mjs players             liste les joueurs
//   node scripts/admin.mjs invites             liste les invitations
//   node scripts/admin.mjs password <id>       nouveau mot de passe provisoire (mot de passe oublié)
//   node scripts/admin.mjs revoke <id>         coupe tous les accès d'un joueur
// Le secret d'administration est lu dans ~/.config/prompt-and-gambling/admin.json : { "url": "...", "token": "..." }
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
const date = s => new Date(s * 1000).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

const [cmd, arg] = process.argv.slice(2);
if (cmd === "invite" || cmd === "invite-admin") {
  const r = await call("/admin/invites", { label: arg || "", admin: cmd === "invite-admin" });
  console.log(`${r.url}\nUtilisable une seule fois, jusqu'au ${date(r.expires)}.`);
} else if (cmd === "players") {
  for (const p of await call("/admin/players")) {
    console.log(`${p.id}  ${p.pseudo.padEnd(20)} ${p.disabled ? "révoqué" : "actif  "}  depuis le ${date(p.created)}  IA ${p.hook ? "branchée" : "non"}`);
  }
} else if (cmd === "invites") {
  for (const i of await call("/admin/invites")) {
    console.log(`${(i.label || "sans nom").padEnd(20)} ${i.used_by ? "utilisée" : i.expires < Date.now() / 1000 ? "expirée" : "en attente"}  créée le ${date(i.created)}`);
  }
} else if (cmd === "password" && arg) {
  const r = await call(`/admin/players/${arg}/password`, {});
  console.log(`Nouveau mot de passe de ${r.pseudo} : ${r.password}\nIl est déconnecté partout, il se reconnecte avec celui-ci.`);
} else if (cmd === "revoke" && arg) {
  const r = await call(`/admin/players/${arg}/revoke`, {});
  console.log(`${r.pseudo} n'a plus accès au casino.`);
} else {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 10).join("\n").replace(/^\/\/ ?/gm, ""));
}
