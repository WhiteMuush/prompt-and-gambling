// Entry gate: online, a session (or an invite link) is required before the casino loads.
// Locally, /api/me does not exist and the casino loads straight away.
(async () => {
  const gate = document.getElementById("gate");
  let online = false, me = null;
  try {
    const r = await fetch("/api/me", { cache: "no-store" });
    if ((r.headers.get("content-type") || "").includes("json")) {
      online = true;
      const d = await r.json();
      if (d.id) me = d;
    }
  } catch { /* offline: let the casino handle it */ }
  window.CASINO = { online, me };

  const join = location.hash.startsWith("#join=") ? location.hash.slice(6) : null;
  if (!online || (me && !join)) {
    const s = document.createElement("script");
    s.src = "app.js";
    document.body.append(s);
    return;
  }

  gate.classList.remove("hidden");
  document.body.classList.add("gated");
  // an invite link pasted into an open tab does not reload the page by itself
  addEventListener("hashchange", () => { if (location.hash.startsWith("#join=")) location.reload(); });
  const text = gate.querySelector(".gate-text"), form = gate.querySelector("form"), err = gate.querySelector(".gate-error");
  if (join) history.replaceState(null, "", location.pathname); // the code stays neither in the address bar nor in the history
  if (join && me) {
    text.textContent = `You are already signed in as ${me.pseudo}.`;
    form.remove();
    const go = document.createElement("a");
    go.href = "/"; go.className = "primary"; go.textContent = "Enter";
    gate.querySelector(".gate-box").append(go);
    return;
  }
  // sign up with an invite, otherwise sign in
  text.textContent = join ? "Pick a nickname and a password. You will use them to come back, from any device."
    : "Sign in. No account yet? You need an invite link.";
  form.password.autocomplete = join ? "new-password" : "current-password";
  form.pseudo.focus();
  form.onsubmit = async e => {
    e.preventDefault();
    form.querySelector("button").disabled = true;
    err.textContent = "";
    try {
      const body = { pseudo: form.pseudo.value.trim(), password: form.password.value };
      if (join) body.code = join;
      const r = await fetch(join ? "/api/join" : "/api/login", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Error");
      if (join) location.replace("/#compte");
      location.reload();
    } catch (x) {
      err.textContent = x.message;
      form.querySelector("button").disabled = false;
    }
  };
})();
