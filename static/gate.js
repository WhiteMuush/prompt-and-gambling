// Entry gate: online, a session (or an invite link) is required before the casino loads.
// Locally, /api/me does not exist and the casino loads straight away.
// Welcome screen, once per tab: the letters drop in, then the panel splits along its diagonal.
(() => {
  if (sessionStorage.getItem("intro") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  sessionStorage.setItem("intro", "1");
  const lines = [["Welcome to", "w"], ["Prompt & Gambling", "pg"]];
  const half = () => {
    const h = document.createElement("div");
    h.className = "intro-half";
    const letters = w => [...w].map(ch => `<span>${ch === "&" ? "&amp;" : ch}</span>`).join("");
    // each word stays whole, the line may wrap between words on a phone
    h.innerHTML = lines.map(([t, c]) => `<p class="${c}">${t.split(" ").map(w => `<b>${letters(w)}</b>`).join(" ")}</p>`).join("");
    return h;
  };
  const intro = document.createElement("div");
  intro.className = "intro";
  intro.setAttribute("aria-hidden", "true");
  const a = half(), b = half();
  b.style.visibility = "hidden";
  intro.append(a, b);
  document.body.append(intro);
  const STAGGER = 40, DROP = 900, HOLD = 450, SPLIT = 1100;
  const letters = [...a.querySelectorAll("span")];
  
  letters.forEach((l, i) => l.animate([
    { transform: "translateY(-140%)", opacity: 0 },
    { transform: "translateY(10%)", opacity: 1, offset: .55 },
    { transform: "translateY(-4%)", offset: .78 },
    { transform: "translateY(0)", opacity: 1 },
  ], { duration: DROP, delay: i * STAGGER, easing: "cubic-bezier(.22,1,.36,1)", fill: "backwards" }));
  setTimeout(() => {
    a.style.clipPath = "polygon(0 0, calc(100% + 2px) 0, 0 calc(100% + 2px))";
    b.style.clipPath = "polygon(100% 0, 100% 100%, 0 100%)";
    b.style.visibility = "visible";
    const ease = "cubic-bezier(.76,0,.24,1)";
    a.animate([{ transform: "none" }, { transform: "translate(-100%,-100%)" }], { duration: SPLIT, easing: ease, fill: "forwards" });
    b.animate([{ transform: "none" }, { transform: "translate(100%,100%)" }], { duration: SPLIT, easing: ease, fill: "forwards" })
      .onfinish = () => intro.remove();
  }, (letters.length - 1) * STAGGER + DROP + HOLD);
})();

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
