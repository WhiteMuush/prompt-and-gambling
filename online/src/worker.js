// Entry point: authentication, security checks, then routing to the Durable Objects.
import hookScript from "../hook/points_hook.py";
import opencodePlugin from "../hook/opencode-plugin.js";
export { Registry } from "./registry.js";
export { Player } from "./player.js";
export { Lobby } from "./lobby.js";
import { SESSION_TTL } from "./registry.js";
import { siteOrigin, canonicalRedirect } from "./site.js";

const COOKIE = "__Host-casino";
const MAX_BODY = 16 * 1024;
const GROUP_SIZE = 20;
const PSEUDO = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{1,19}$/u;
// Claude Code sends Stop and PostToolUse, OpenCode sends reply and tool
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

// constant-time comparison, on hashes so lengths are equal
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
  if (!type.startsWith("application/json")) throw new Error("Content-Type application/json expected");
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > MAX_BODY) throw new Error("Request too large");
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Error("Request too large");
  const body = text ? JSON.parse(text) : {};
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid request");
  return body;
}

// PBKDF2-SHA256, 16-byte salt. 30,000 rounds (~6 ms): the free plan allows 10 ms of CPU per request.
// Online guessing stays out of reach thanks to the lock after 5 failures.
const ITER = 30000;
const b64 = u => btoa(String.fromCharCode(...u));
async function derive(password, salt, iterations = ITER) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(await derive(password, salt))}`;
}
async function checkPassword(password, stored) {
  const [, iter, salt, hash] = stored.split("$");
  const n = Number(iter);
  if (!Number.isInteger(n) || n < 10000 || n > 100000) return false;
  const got = await derive(password, Uint8Array.from(atob(salt), c => c.charCodeAt(0)), n);
  const want = Uint8Array.from(atob(hash), c => c.charCodeAt(0));
  return got.length === want.length && crypto.subtle.timingSafeEqual(got, want);
}
const PASSWORD_RULE = "Password must be at least 8 characters";
const validPassword = p => typeof p === "string" && p.length >= 8 && p.length <= 200;
// computed even for an unknown nickname: timing does not reveal which nicknames exist
const DUMMY = "pbkdf2$30000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

const registry = env => env.REGISTRY.getByName("registry");
const playerOf = (env, id) => env.PLAYER.getByName(id);
const lobby = env => env.LOBBY.getByName("lobby");

async function currentPlayer(request, env) {
  const c = cookie(request);
  if (!c || c.length > 100) return null;
  return registry(env).session(await sha256(c));
}

async function invite(env, url, label, admin = false, uses = 1) {
  const code = token();
  const { expires } = await registry(env).createInvite(await sha256(code), String(label || "").slice(0, 60), admin, uses);
  // the code travels in the fragment (#): it never shows up in any server log
  return { url: `${siteOrigin(env, url)}/#join=${code}`, expires };
}

async function handleAdmin(request, env, url) {
  const auth = request.headers.get("Authorization") || "";
  if (!env.ADMIN_TOKEN || !auth.startsWith("Bearer ") || !(await sameSecret(auth.slice(7), env.ADMIN_TOKEN))) {
    return fail(401, "Access denied");
  }
  const reg = registry(env);
  if (url.pathname === "/admin/invites" && request.method === "POST") {
    const body = await readJson(request);
    const uses = Number.isInteger(body.uses) && body.uses >= 1 && body.uses <= 100 ? body.uses : 1;
    return json(await invite(env, url, body.label, body.admin === true && uses === 1, uses));
  }
  if (url.pathname === "/admin/invites" && request.method === "GET") return json(await reg.listInvites());
  if (url.pathname === "/admin/players" && request.method === "GET") return json(await reg.listPlayers());
  if (url.pathname === "/admin/pot/draw" && request.method === "POST") return json(await lobby(env).drawNow());
  if (url.pathname === "/admin/board" && request.method === "GET") return json(await lobby(env).board());
  if (url.pathname === "/admin/board/refresh" && request.method === "POST") {
    const players = (await reg.listPlayers()).filter(p => !p.disabled);
    const done = [];
    for (const p of players) done.push(await playerOf(env, p.id).refresh());
    return json(done.filter(Boolean));
  }
  if (url.pathname === "/admin/reset" && request.method === "POST") {
    const players = (await reg.listPlayers()).filter(p => !p.disabled);
    const done = [];
    for (const p of players) done.push({ pseudo: p.pseudo, ...(await playerOf(env, p.id).reset()) });
    await lobby(env).clearFeed();
    return json(done);
  }
  const lg = url.pathname.match(/^\/admin\/players\/([a-f0-9-]{36})\/ledger$/);
  if (lg && request.method === "GET") return json(await playerOf(env, lg[1]).ledger(500));
  const bal = url.pathname.match(/^\/admin\/players\/([a-f0-9-]{36})\/balance$/);
  if (bal && request.method === "POST") {
    const { balance } = await readJson(request);
    if (!Number.isSafeInteger(balance) || balance < 0 || balance > 1e9) return fail(400, "Balance: a whole number from 0 to 1,000,000,000");
    if (!(await reg.listPlayers()).some(p => p.id === bal[1])) return fail(404, "Unknown player");
    return json(await playerOf(env, bal[1]).setBalance(balance));
  }
  const pw = url.pathname.match(/^\/admin\/players\/([a-f0-9-]{36})\/password$/);
  if (pw && request.method === "POST") {
    const temp = token().slice(0, 12);
    const pseudo = await reg.setPassword(pw[1], await hashPassword(temp));
    if (!pseudo) return fail(404, "Unknown player");
    return json({ pseudo, password: temp });
  }
  const m = url.pathname.match(/^\/admin\/players\/([a-f0-9-]{36})\/revoke$/);
  if (m && request.method === "POST") {
    const pseudo = await reg.revokePlayer(m[1]);
    if (!pseudo) return fail(404, "Unknown player");
    await lobby(env).remove(m[1], pseudo);
    return json({ ok: true, pseudo });
  }
  return fail(404, "Not found");
}

async function handleApi(request, env, url) {
  const path = url.pathname.slice(5);
  const post = request.method === "POST";

  // a third-party site cannot trigger an action: the origin must be ours
  // earn and setup come from a script on the player's machine, authenticated by token or code
  if (post && path !== "earn" && path !== "setup" && request.headers.get("Origin") !== url.origin) return fail(403, "Origin refused");

  if (path === "setup" && post) {
    const body = await readJson(request);
    if (typeof body.code !== "string" || body.code.length > 100) return fail(400, "Invalid code");
    const t = token();
    const who = await registry(env).redeemSetupCode(await sha256(body.code), await sha256(t));
    if (!who) return fail(401, "Code expired or already used: copy the command again from House, Account");
    return json({ token: t, pseudo: who.pseudo });
  }

  if (path === "earn" && post) {
    const auth = request.headers.get("Authorization") || "";
    if (!auth.startsWith("Bearer ") || auth.length > 120) return fail(401, "Jeton manquant");
    const who = await registry(env).hookPlayer(await sha256(auth.slice(7)));
    if (!who) return fail(401, "Invalid token");
    const body = await readJson(request);
    if (body.check) return json({ pseudo: who.pseudo, ...(await playerOf(env, who.id).summary()) });
    if (!Object.hasOwn(EVENTS, body.event) || typeof body.id !== "string" || !/^[a-f0-9-]{8,64}$/.test(body.id)) {
      return fail(400, "Invalid event");
    }
    return json(await playerOf(env, who.id).earn(EVENTS[body.event], body.id));
  }

  if (path === "join" && post) {
    const body = await readJson(request);
    const pseudo = String(body.pseudo || "").trim();
    if (typeof body.code !== "string" || body.code.length > 100) return fail(400, "Invalid invite");
    if (!PSEUDO.test(pseudo)) return fail(400, "Nickname of 2 to 20 characters: letters, digits, space, dot, dash");
    if (!validPassword(body.password)) return fail(400, PASSWORD_RULE);
    const session = token(), id = crypto.randomUUID();
    const r = await registry(env).join(await sha256(body.code), pseudo, await hashPassword(body.password), id, await sha256(session));
    if (r.error) return fail(400, r.error);
    const p = playerOf(env, id);
    await p.setup(id, pseudo);
    await lobby(env).update(id, { pseudo, ...(await p.summary()), biggest_win: 0 }, null);
    return json({ pseudo }, 200, { "Set-Cookie": setCookie(session, SESSION_TTL) });
  }

  if (path === "login" && post) {
    const body = await readJson(request);
    const pseudo = String(body.pseudo || "").trim().slice(0, 20);
    const password = typeof body.password === "string" ? body.password.slice(0, 200) : "";
    const reg = registry(env);
    const ip = request.headers.get("CF-Connecting-IP") || "local";
    const who = await reg.credentials(pseudo, ip);
    const good = await checkPassword(password, who ? who.pass : DUMMY);
    if (who && who.locked) return fail(429, "Too many attempts: try again in 15 minutes");
    if (!who || !good) {
      if (who) await reg.loginFailed(who.id, ip);
      return fail(401, "Wrong nickname or password");
    }
    const session = token();
    await reg.loginOk(who.id, ip, await sha256(session));
    return json({ pseudo: who.pseudo }, 200, { "Set-Cookie": setCookie(session, SESSION_TTL) });
  }

  const me = await currentPlayer(request, env);
  if (path === "me") return json(me ? { online: true, ...me } : { online: true });
  if (!me) return fail(401, "Sign-in required");
  const p = playerOf(env, me.id);

  if (path === "wallet" && !post) {
    const since = Math.max(0, Number.parseInt(url.searchParams.get("since") || "0", 10) || 0);
    return json(await p.wallet(since));
  }
  if (path === "shop" && !post) return json((await import("./casino.js")).publicShop());
  if (path === "board" && !post) return json(await lobby(env).board());
  if (path === "ledger" && !post) return json(await p.ledger(100));
  if (path === "live" && !post) {
    if (request.headers.get("Origin") !== url.origin) return fail(403, "Origin refused");
    return lobby(env).fetch(request);
  }
  if (path === "account" && !post) return json({ pseudo: me.pseudo, hook: await registry(env).hasHookToken(me.id) });

  if (!post) return fail(404, "Not found");
  const body = await readJson(request);
  if (path === "setup-code") {
    const code = token();
    await registry(env).createSetupCode(me.id, await sha256(code));
    return json({ code });
  }
  if (path === "invite") {
    if (!me.admin) return fail(403, "Only the organizer can invite");
    return json(await invite(env, url, body.label, false, body.group === true ? GROUP_SIZE : 1));
  }
  if (path === "shop/curse") {
    if (typeof body.target !== "string" || typeof body.id !== "string") return fail(400, "Invalid request");
    if (!(await registry(env).isPlayer(body.target))) return fail(400, "Player not found");
    const r = await p.curseCast(body.id, body.target, body.consent === true);
    return json(r.body, r.status);
  }
    if (path === "pot/deposit") {
    const r = await p.potDeposit(body.amount);
    return json(r.body, r.status);
  }
  if (path === "account/rename") {
    const pseudo = typeof body.pseudo === "string" ? body.pseudo.trim() : "";
    if (!PSEUDO.test(pseudo)) return fail(400, "Nickname of 2 to 20 characters: letters, digits, space, dot, dash");
    const r = await registry(env).rename(me.id, pseudo);
    if (r.error) return fail(400, r.error);
    await p.setup(me.id, pseudo);
    await lobby(env).rename(me.id, r.old, pseudo);
    return json({ pseudo });
  }
  if (path === "logout") {
    await registry(env).logout(await sha256(cookie(request)));
    return json({ ok: true }, 200, { "Set-Cookie": setCookie("", 0) });
  }
  if (path === "account/delete") {
    if (body.confirm !== me.pseudo) return fail(400, "Type your nickname to confirm");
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
    const moved = canonicalRedirect(request, env);
    if (moved) return secure(moved);
    try {
      if (url.pathname.startsWith("/api/")) return secure(await handleApi(request, env, url));
      if (url.pathname.startsWith("/admin/")) return secure(await handleAdmin(request, env, url));
      if (url.pathname === "/hook.py") {
        return secure(new Response(hookScript.replaceAll("__SERVER_URL__", siteOrigin(env, url)), {
          headers: { "Content-Type": "text/x-python; charset=utf-8", "Cache-Control": "no-cache" },
        }));
      }
      if (url.pathname === "/opencode-plugin.js") {
        return secure(new Response(opencodePlugin, {
          headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" },
        }));
      }
      if (request.method !== "GET" && request.method !== "HEAD") return secure(fail(405, "Method not allowed"));
      return secure(await env.ASSETS.fetch(request));
    } catch (e) {
      const known = e instanceof SyntaxError || /expected|too large|Invalid request/.test(e.message);
      if (!known) console.error(e);
      return secure(fail(known ? 400 : 500, known ? "Invalid request" : "Internal error"));
    }
  },
};
