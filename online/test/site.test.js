import { test } from "node:test";
import assert from "node:assert/strict";
import { siteOrigin, canonicalRedirect } from "../src/site.js";

const env = { SITE_URL: "https://promptandgambling.site" };
const get = u => ({ method: "GET", url: u });

test("invites use the site address, whatever host served the request", () => {
  assert.equal(siteOrigin(env, new URL("https://prompt-and-gambling.x.workers.dev/api/invite")), "https://promptandgambling.site");
  assert.equal(siteOrigin(env, new URL("https://www.promptandgambling.site/admin/invites")), "https://promptandgambling.site");
});

test("local dev keeps its own address", () => {
  assert.equal(siteOrigin(env, new URL("http://127.0.0.1:8788/x")), "http://127.0.0.1:8788");
  assert.equal(siteOrigin(env, new URL("http://localhost:8787/x")), "http://localhost:8787");
  assert.equal(siteOrigin({}, new URL("https://a.workers.dev/x")), "https://a.workers.dev");
});

test("pages on another host redirect to the site, path and hash-free query kept", () => {
  const r = canonicalRedirect(get("https://www.promptandgambling.site/shop?x=1"), env);
  assert.equal(r.status, 301);
  assert.equal(r.headers.get("Location"), "https://promptandgambling.site/shop?x=1");
  assert.equal(canonicalRedirect(get("https://prompt-and-gambling.x.workers.dev/"), env).headers.get("Location"), "https://promptandgambling.site/");
});

test("no redirect on the site itself, in local dev, or for API, admin and hook calls", () => {
  assert.equal(canonicalRedirect(get("https://promptandgambling.site/"), env), null);
  assert.equal(canonicalRedirect(get("http://127.0.0.1:8788/"), env), null);
  assert.equal(canonicalRedirect(get("https://a.workers.dev/api/wallet"), env), null);
  assert.equal(canonicalRedirect(get("https://a.workers.dev/admin/invites"), env), null);
  assert.equal(canonicalRedirect({ method: "POST", url: "https://a.workers.dev/" }, env), null);
  assert.equal(canonicalRedirect(get("https://a.workers.dev/"), {}), null);
});

test("same host over http is not redirected (wrangler dev rewrites requests to the route host in http)", () => {
  assert.equal(canonicalRedirect(get("http://promptandgambling.site/"), env), null);
});
