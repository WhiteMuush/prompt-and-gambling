// One public address: invites, hook installs and pages all point to SITE_URL.
const LOCAL = /^(127\.0\.0\.1|localhost)$/;

export function siteOrigin(env, url) {
  if (!env.SITE_URL || LOCAL.test(url.hostname)) return url.origin;
  return new URL(env.SITE_URL).origin;
}

// API and admin calls stay served on every host: hooks already installed with an older address keep earning
export function canonicalRedirect(request, env) {
  const url = new URL(request.url);
  const target = siteOrigin(env, url);
  if (new URL(target).hostname === url.hostname) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/admin/")) return null;
  return new Response(null, { status: 301, headers: { Location: target + url.pathname + url.search } });
}
