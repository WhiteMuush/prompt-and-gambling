// The online engine answering the page's /api calls in the browser: the playable demo, no server
import * as C from "../online/src/casino.js";

export const KEY = "pg-demo-wallet";

export function createDemoApi(storage) {
  const fresh = () => {
    const w = C.defaultWallet();
    w.boosts.free_spins = C.START_FREE_SPINS;
    return w;
  };
  const load = () => {
    let w = null;
    try { w = JSON.parse(storage.getItem(KEY)); } catch { /* damaged: start over */ }
    return C.normalize(w && typeof w === "object" && !Array.isArray(w) ? w : fresh());
  };
  const save = w => storage.setItem(KEY, JSON.stringify(w));
  const ok = body => ({ status: 200, body });
  const fail = (status, error) => ({ status, body: { error } });

  // the visitor has no AI plugged in: a simulated one works at the online pace while the page polls
  const simulateAi = w => { C.earn(w, "Stop"); C.earn(w, "PostToolUse"); };

  function post(w, route, body) {
    if (route === "shop/curse") {
      // alone in the demo, the only target is yourself: what the curse takes comes straight back, only the price is lost
      C.curseCast(w, body?.id, body?.consent === true);
      const r = C.curseReceive(w, body.id, "You");
      w.balance += r.stolen || 0;
      w.boosts.free_spins += r.spins || 0;
      return { outcome: r.outcome, stolen: 0, spins: 0, balance: w.balance };
    }
    return C.handle(w, route, body);
  }

  function request(method, path, body) {
    const [route, query = ""] = path.split("?");
    if (method === "GET") {
      if (route === "shop") return ok(C.publicShop());
      if (route !== "wallet") return null;
      const w = load();
      simulateAi(w);
      const since = Number.parseInt(new URLSearchParams(query).get("since") || "0", 10) || 0;
      const out = C.publicWallet(w, Math.max(0, since));
      save(w);
      return ok(out);
    }
    const w = load();
    let result;
    try {
      result = post(w, route, body);
    } catch (e) {
      if (e instanceof C.BetError) return fail(400, e.message);
      throw e;
    }
    if (!result) return fail(404, "Not available in the demo");
    save(w);
    return ok(result);
  }

  return { request, reset: () => storage.removeItem(KEY) };
}
