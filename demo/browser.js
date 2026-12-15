// Loaded before gate.js on the demo site: every /api call of the page is answered here, in the browser
import { createDemoApi } from "./api.js";

const api = createDemoApi(localStorage);
const realFetch = window.fetch.bind(window);

window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url, location.href);
  const at = url.pathname.indexOf("/api/");
  if (url.origin !== location.origin || at < 0) return realFetch(input, init);
  let body = {};
  try { body = init.body ? JSON.parse(init.body) : {}; } catch { body = null; }
  const r = api.request((init.method || "GET").toUpperCase(), url.pathname.slice(at + 5) + url.search, body);
  // no JSON for /api/me: the page runs as the local casino, alone
  if (!r) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain" } });
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
};

document.addEventListener("click", e => {
  if (!e.target.closest("#demo-reset")) return;
  e.preventDefault();
  if (!confirm("Start the demo over with a fresh wallet?")) return;
  api.reset();
  location.reload();
});
