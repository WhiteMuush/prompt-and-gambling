// Point d'entrée : authentification, contrôles de sécurité, puis aiguillage vers les Durable Objects.
import hookScript from "../hook/casino_hook.py";
import opencodePlugin from "../hook/opencode-casino.js";
export { Registry } from "./registry.js";
export { Player } from "./player.js";
export { Lobby } from "./lobby.js";
import { SESSION_TTL } from "./registry.js";

const COOKIE = "__Host-casino";
const MAX_BODY = 16 * 1024;
const PSEUDO = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{1,19}$/u;
// Claude Code envoie Stop et PostToolUse, OpenCode envoie reply et tool
const EVENTS = { Stop: "Stop", PostToolUse: "PostToolUse", reply: "Stop", tool: "PostToolUse" };

const SECURITY_HEADERS = {
  "Content-Security-Policy": [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "style-src-attr 'unsafe-inline'",
    "img-src 'self' data:", "font-src 'self'", "connect-src 'self'", "frame-ancestors 'none'",
    "base-uri 'none'", "form-action 'none'", "object-src 'none'",
  ].join("; "),
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow",
};

function secure(res) {
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  return out;
}

const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
const fail = (status, error) => json({ error }, status);

function token() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// comparaison à temps constant, sur les empreintes pour avoir des longueurs égales
async function sameSecret(a, b) {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  return crypto.subtle.timingSafeEqual(new TextEncoder().encode(x), new TextEncoder().encode(y));
}

function cookie(request) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return null;
}

const setCookie = (value, maxAge) => `${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;

async function readJson(request) {
  const type = request.headers.get("Content-Type") || "";
  if (!type.startsWith("application/json")) throw new Error("Content-Type application/json attendu");
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > MAX_BODY) throw new Error("Requête trop grosse");
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Error("Requête trop grosse");
  const body = text ? JSON.parse(text) : {};
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Requête invalide");
  return body;
}

const registry = env => env.REGISTRY.getByName("registry");
const playerOf = (env, id) => env.PLAYER.getByName(id);
const lobby = env => env.LOBBY.getByName("lobby");

async function currentPlayer(request, env) {
  const c = cookie(request);
  if (!c || c.length > 100) return null;
  return registry(env).session(await sha256(c));
}

async function handleAdmin(request, env, url) {
  const auth = request.headers.get("Authorization") || "";
  if (!env.ADMIN_TOKEN || !auth.startsWith("Bearer ") || !(await sameSecret(auth.slice(7), env.ADMIN_TOKEN))) {
    return fail(401, "Accès refusé");
  }
  const reg = registry(env);
  if (url.pathname === "/admin/invites" && request.method === "POST") {
    const body = await readJson(request);
    const label = String(body.label || "").slice(0, 60);
    const code = token();
    const { expires } = await reg.createInvite(await sha256(code), label);
    // le code voyage dans le fragment (#) : il n'apparaît dans aucun journal de serveur
    return json({ url: `${url.origin}/#join=${code}`, expires });
  }
  if (url.pathname === "/admin/invites" && request.method === "GET") return json(await reg.listInvites());
  if (url.pathname === "/admin/players" && request.method === "GET") return json(await reg.listPlayers());
  const m = url.pathname.match(/^\/admin\/players\/([a-f0-9-]{36})\/revoke$/);
  if (m && request.method === "POST") {
    const pseudo = await reg.revokePlayer(m[1]);
    if (!pseudo) return fail(404, "Joueur inconnu");
    await lobby(env).remove(m[1], pseudo);
    return json({ ok: true, pseudo });
  }
  return fail(404, "Inconnu");
}

async function handleApi(request, env, url) {
  const path = url.pathname.slice(5);
  const post = request.method === "POST";

  // un site tiers ne peut pas déclencher d'action : l'origine doit être la nôtre
  if (post && path !== "earn" && request.headers.get("Origin") !== url.origin) return fail(403, "Origine refusée");

  if (path === "earn" && post) {
    const auth = request.headers.get("Authorization") || "";
    if (!auth.startsWith("Bearer ") || auth.length > 120) return fail(401, "Jeton manquant");
    const who = await registry(env).hookPlayer(await sha256(auth.slice(7)));
    if (!who) return fail(401, "Jeton invalide");
    const body = await readJson(request);
    if (body.check) return json({ pseudo: who.pseudo, ...(await playerOf(env, who.id).summary()) });
    if (!Object.hasOwn(EVENTS, body.event) || typeof body.id !== "string" || !/^[a-f0-9-]{8,64}$/.test(body.id)) {
      return fail(400, "Événement invalide");
    }
    return json(await playerOf(env, who.id).earn(EVENTS[body.event], body.id));
  }

  if (path === "join" && post) {
    const body = await readJson(request);
    const pseudo = String(body.pseudo || "").trim();
    if (typeof body.code !== "string" || body.code.length > 100) return fail(400, "Invitation invalide");
    if (!PSEUDO.test(pseudo)) return fail(400, "Pseudo de 2 à 20 caractères : lettres, chiffres, espace, point, tiret");
    const session = token(), id = crypto.randomUUID();
    const r = await registry(env).join(await sha256(body.code), pseudo, id, await sha256(session));
    if (r.error) return fail(400, r.error);
    const p = playerOf(env, id);
    await p.setup(id, pseudo);
    await lobby(env).update(id, { pseudo, ...(await p.summary()), biggest_win: 0 }, null);
    return json({ pseudo }, 200, { "Set-Cookie": setCookie(session, SESSION_TTL) });
  }

  const me = await currentPlayer(request, env);
  if (path === "me") return json(me ? { online: true, ...me } : { online: true });
  if (!me) return fail(401, "Connexion requise");
  const p = playerOf(env, me.id);

  if (path === "wallet" && !post) {
    const since = Math.max(0, Number.parseInt(url.searchParams.get("since") || "0", 10) || 0);
    return json(await p.wallet(since));
  }
  if (path === "shop" && !post) return json((await import("./casino.js")).publicShop());
  if (path === "board" && !post) return json(await lobby(env).board());
  if (path === "ledger" && !post) return json(await p.ledger(100));
  if (path === "live" && !post) {
    if (request.headers.get("Origin") !== url.origin) return fail(403, "Origine refusée");
    return lobby(env).fetch(request);
  }
  if (path === "account" && !post) return json({ pseudo: me.pseudo, hook: await registry(env).hasHookToken(me.id) });

  if (!post) return fail(404, "Inconnu");
  const body = await readJson(request);
  if (path === "hook-token") {
    const t = token();
    await registry(env).setHookToken(me.id, await sha256(t));
    return json({ token: t });
  }
  if (path === "logout") {
    await registry(env).logout(await sha256(cookie(request)));
    return json({ ok: true }, 200, { "Set-Cookie": setCookie("", 0) });
  }
  if (path === "account/delete") {
    if (body.confirm !== me.pseudo) return fail(400, "Tape ton pseudo pour confirmer");
    await registry(env).deletePlayer(me.id);
    await lobby(env).remove(me.id, me.pseudo);
    await p.destroy();
    return json({ ok: true }, 200, { "Set-Cookie": setCookie("", 0) });
  }
  const r = await p.act(path, body);
  return json(r.body, r.status);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/api/")) return secure(await handleApi(request, env, url));
      if (url.pathname.startsWith("/admin/")) return secure(await handleAdmin(request, env, url));
      if (url.pathname === "/hook.py") {
        return secure(new Response(hookScript.replace("__CASINO_URL__", url.origin), {
          headers: { "Content-Type": "text/x-python; charset=utf-8", "Cache-Control": "no-cache" },
        }));
      }
      if (url.pathname === "/opencode-casino.js") {
        return secure(new Response(opencodePlugin, {
          headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" },
        }));
      }
      if (request.method !== "GET" && request.method !== "HEAD") return secure(fail(405, "Méthode refusée"));
      return secure(await env.ASSETS.fetch(request));
    } catch (e) {
      const known = e instanceof SyntaxError || /attendu|trop grosse|invalide/.test(e.message);
      if (!known) console.error(e);
      return secure(fail(known ? 400 : 500, known ? "Requête invalide" : "Erreur interne"));
    }
  },
};
