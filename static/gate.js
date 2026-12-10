// Porte d'entrée : en ligne, il faut une session (ou un lien d'invitation) avant de charger le casino.
// En local, /api/me n'existe pas et le casino se charge directement.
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
  } catch { /* hors ligne : on laisse le casino gérer */ }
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
  // un lien d'invitation collé dans un onglet déjà ouvert ne recharge pas la page tout seul
  addEventListener("hashchange", () => { if (location.hash.startsWith("#join=")) location.reload(); });
  const text = gate.querySelector(".gate-text"), form = gate.querySelector("form"), err = gate.querySelector(".gate-error");
  if (join) history.replaceState(null, "", location.pathname); // le code ne reste ni dans l'adresse ni dans l'historique
  if (join && me) {
    text.textContent = `Tu es déjà connecté en tant que ${me.pseudo}.`;
    form.remove();
    const go = document.createElement("a");
    go.href = "/"; go.className = "primary"; go.textContent = "Entrer";
    gate.querySelector(".gate-box").append(go);
    return;
  }
  // inscription avec une invitation, sinon connexion
  text.textContent = join ? "Choisis ton pseudo et ton mot de passe. Ils te serviront à revenir, sur n'importe quel appareil."
    : "Connecte-toi. Pas encore de compte ? Il faut un lien d'invitation.";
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
      if (!r.ok) throw new Error(d.error || "Erreur");
      if (join) location.replace("/#compte");
      location.reload();
    } catch (x) {
      err.textContent = x.message;
      form.querySelector("button").disabled = false;
    }
  };
})();
