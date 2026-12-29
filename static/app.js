const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const REDUCE = matchMedia("(prefers-reduced-motion: reduce)").matches;
const phone = matchMedia("(max-width:600px), (max-height:520px)");
const sleep = ms => new Promise(r => setTimeout(r, REDUCE ? 0 : ms));
const fmt = n => n.toLocaleString("en-US");
const easeOut = (t, p = 3) => 1 - (1 - t) ** p;

let balance = null, shown = 0, lastEvent = null, busy = false, W = null, SHOP = null;
const ONLINE = !!window.CASINO?.online, ME = window.CASINO?.me || null;
const esc = v => String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
if (ONLINE) $$("[data-online]").forEach(el => el.classList.remove("hidden"));

/* ---------- Son (Web Audio, aucun fichier) ---------- */
const sfx = (() => {
  let ctx = null, on = localStorage.getItem("casino-son") !== "off";
  const ac = () => { if (!ctx) ctx = new AudioContext(); if (ctx.state === "suspended") ctx.resume(); return ctx; };
  const noise = (dur, freq, q, gain) => {
    if (!on) return;
    const c = ac(), len = Math.ceil(c.sampleRate * dur), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    f.type = "bandpass"; f.frequency.value = freq; f.Q.value = q; g.gain.value = gain;
    src.buffer = buf; src.connect(f).connect(g).connect(c.destination); src.start();
  };
  const tone = (freq, at, dur, gain = .12, type = "triangle") => {
    if (!on) return;
    const c = ac(), o = c.createOscillator(), g = c.createGain(), t = c.currentTime + at;
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + .05);
  };
  return {
    get on() { return on; },
    toggle() { on = !on; localStorage.setItem("casino-son", on ? "on" : "off"); if (on) this.chip(); return on; },
    tick: () => noise(.018, 3200, 6, .35),
    clack: () => noise(.05, 900, 2, .6),
    chip: () => { noise(.03, 2400, 3, .4); setTimeout(() => noise(.03, 2800, 3, .3), 45); },
    card: () => noise(.09, 1800, .7, .25),
    win: big => { const notes = big ? [523, 659, 784, 1047, 1319, 1568] : [523, 659, 784]; notes.forEach((f, i) => tone(f, i * .09, big ? .5 : .3)); },
    jackpot: () => { for (let k = 0; k < 3; k++) [523, 659, 784, 1047].forEach((f, i) => tone(f * (1 + k * .25), k * .45 + i * .08, .5, .1)); },
    near: () => { tone(392, 0, .18, .08); tone(370, .16, .3, .08); },
  };
})();
const soundBtn = document.getElementById("sound");
const SPEAKER = `<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/>`;
const paintSound = () => {
  soundBtn.setAttribute("aria-pressed", sfx.on);
  soundBtn.setAttribute("aria-label", sfx.on ? "Sound on, mute" : "Sound off, unmute");
  soundBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${SPEAKER}${sfx.on ? `<path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>` : `<path d="M16 9.5l5 5M21 9.5l-5 5"/>`}</svg>`;
};
paintSound();
soundBtn.onclick = () => { sfx.toggle(); paintSound(); };
const modeBtn = document.getElementById("mode");
const SUN = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></svg>`;
const MOON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>`;
const paintMode = () => {
  const dark = isDark();
  modeBtn.innerHTML = dark ? MOON : SUN;
  modeBtn.setAttribute("aria-label", dark ? "Dark mode, switch to light" : "Light mode, switch to dark");
  modeBtn.hidden = document.body.dataset.equipped !== "papier";
  placeRules();
};
modeBtn.onclick = () => { localStorage.setItem("mode", isDark() ? "light" : "dark"); applyTheme(); };
document.addEventListener("themechange", paintMode);
paintMode();

async function api(path, body) {
  const res = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  // session expired or revoked: the entrance gate takes over
  if (res.status === 401 && ONLINE) { location.reload(); throw new Error("Sign-in required"); }
  const data = await res.json().catch(() => ({ error: "Server unreachable" }));
  if (!res.ok) throw new Error(data.error || "Erreur");
  return data;
}

function toast(html, err = false) {
  const t = document.createElement("div");
  t.className = "toast" + (err ? " err" : "");
  t.innerHTML = html;
  $("#toasts").append(t);
  setTimeout(() => t.remove(), 3500);
}

function setBalance(v) {
  const el = $("#balance"), from = shown, start = performance.now();
  balance = v;
  paintChips();
  if (v > from) { el.parentElement.classList.add("up"); setTimeout(() => el.parentElement.classList.remove("up"), 900); }
  const step = now => {
    const k = REDUCE ? 1 : Math.min(1, (now - start) / 700);
    shown = Math.round(from + (v - from) * easeOut(k));
    el.textContent = fmt(shown);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function countTo(el, v) {
  const from = +el.dataset.v || v, start = performance.now();
  el.dataset.v = v;
  if (from === v || REDUCE) { el.textContent = fmt(v); return; }
  const step = now => {
    const k = Math.min(1, (now - start) / 900);
    el.textContent = fmt(Math.round(from + (v - from) * easeOut(k)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

async function poll() {
  try {
    const w = await api(`/api/wallet?since=${lastEvent ?? 0}`);
    const gained = w.events.reduce((a, e) => a + e.amount, 0);
    if (lastEvent !== null && gained > 0) toast(`<b>+${fmt(gained)}</b> ${ONLINE ? "thanks to your AI" : "Claude Code"}`);
    if (lastEvent !== null) for (const c of w.curse_events || []) toast(`<b>Cursed</b> ${esc(c.label)}${c.amount ? ` <b>${fmt(c.amount)}</b>` : ""}`, true);
    lastEvent = w.last_event;
    if (!busy && w.balance !== balance) setBalance(w.balance);
    applyWallet(w);
  } catch { /* server away: retry */ }
}

/* ---------- Win effects ---------- */
function celebrate(amount, level, text, extra = "") {
  if (REDUCE || level < 0) return;
  const fx = $("#fx");
  const big = document.createElement("div");
  big.className = "big-win" + (text ? " text" : "") + (level >= 3 ? " jackpot" : "") + (extra ? " " + extra : "");
  big.textContent = text || (level >= 3 ? `JACKPOT +${fmt(amount)}` : `+${fmt(amount)}`);
  fx.append(big);
  big.animate([
    { opacity: 0, transform: "translate(-50%,-50%) scale(.4)" },
    { opacity: 1, transform: "translate(-50%,-50%) scale(1.05)", offset: .25 },
    { opacity: 1, transform: "translate(-50%,-50%) scale(1)", offset: .7 },
    { opacity: 0, transform: "translate(-50%,-90%) scale(1)" },
  ], { duration: level > 2 ? 4200 : level > 1 ? 2600 : 1600, easing: "cubic-bezier(.22,1,.36,1)" }).onfinish = () => big.remove();
  if (level < 2) return;
  confetti(level > 2 ? 120 : 50);
}

function confetti(count) {
  if (REDUCE) return;
  const fx = $("#fx");
  const glyphs = ["♥", "♦", "♣", "♠", "✻", "7"];
  for (let i = 0; i < count; i++) {
    const s = document.createElement("span");
    s.className = "confetti" + (Math.random() < .45 ? " red" : "");
    s.textContent = glyphs[i % glyphs.length];
    s.style.left = Math.random() * 100 + "vw";
    s.style.fontSize = 18 + Math.random() * 34 + "px";
    fx.append(s);
    const drift = (Math.random() - .5) * 240, rot = (Math.random() - .5) * 720;
    s.animate([
      { transform: "translate(0,-10vh) rotate(0)", opacity: 1 },
      { transform: `translate(${drift}px,110vh) rotate(${rot}deg)`, opacity: .9 },
    ], { duration: 2200 + Math.random() * 1800, delay: Math.random() * 600, easing: "cubic-bezier(.3,.1,.6,1)", fill: "backwards" })
      .onfinish = () => s.remove();
  }
}

// mirrors the server: an opening bet is at least 1% of the balance
const minBet = () => Math.max(1, Math.floor(Math.max(0, balance || 0) / 100));

function betbox(name, def) {
  const box = $(`.betbox[data-bet="${name}"]`);
  box.innerHTML = `<button class="mini" data-op="half" aria-label="Halve the bet">½</button><input type="number" min="1" value="${def}" aria-label="Bet amount"><button class="mini" data-op="double" aria-label="Double the bet">×2</button><button class="mini" data-op="max">Max</button>`;
  const input = $("input", box);
  box.addEventListener("click", e => {
    const op = e.target.dataset.op; if (!op) return;
    let v = parseInt(input.value) || 1;
    v = op === "half" ? Math.floor(v / 2) : op === "double" ? v * 2 : balance;
    input.value = Math.max(minBet(), Math.min(v, balance || v));
  });
  input.addEventListener("focus", () => { input.min = minBet(); input.title = `Minimum ${minBet().toLocaleString("en-US")}`; });
  return () => parseInt(input.value) || 0;
}

function setTitle(text) {
  $("#title").style.setProperty("--len", [...text].length);
  $("#title").innerHTML = [...text].map((c, i) => `<span style="animation-delay:${i * 35}ms">${c === " " ? "&nbsp;" : c}</span>`).join("");
}
$$(".tab[data-game]").forEach(b => b.onclick = e => {
  if (window.curtainBusy) return; // ignore clicks while the House curtain is playing
  if (typeof autoOn !== "undefined" && autoOn) setAuto(false);
  if (busy && !(typeof CG !== "undefined" && CG)) return;
  const go = () => {
    $$(".tab[data-game]").forEach(t => { t.classList.toggle("active", t === b); t.setAttribute("aria-pressed", t === b); });
    $$(".game").forEach(g => g.classList.toggle("active", g.id === b.dataset.game));
    setTitle($("#" + b.dataset.game).dataset.title);
    rulesFor(b.dataset.game);
    history.replaceState(null, "", "#" + b.dataset.game);
  };
  // the curtain plays only for the House: coming in, and leaving it
  const leaving = $("#maison").classList.contains("active") && b.dataset.game !== "maison";
  const entering = b.dataset.game === "maison" && !b.classList.contains("active");
  if (e?.isTrusted && (entering || leaving)) curtain(entering ? [["The House", "pg"]] : [["Welcome to", "w"], ["Prompt & Gambling", "pg"]], { close: true, quick: true, onCovered: go });
  else go();
});
setTitle("Slots");

/* ---------- Rules, three lines per game ---------- */
const RULES = {
  slots: ["Pick your bet, then Spin.",
    "Three matching symbols: big win. Three sparks: the jackpot.",
    "Two hearts or two sparks: small win. First two matching: bet returned."],
  roulette: ["Click the boxes to place chips, then Spin.",
    "The right number pays ×36. Dozen or column ×3. Red, black, even, odd ×2.",
    "When 0 comes up, every bet loses except one placed on 0."],
  blackjack: ["Get closer to 21 than the dealer without going over.",
    "Hit: one more card. Stand: you stop. Double: bet ×2 and exactly one card.",
    "An ace and a ten-value card to start is a blackjack: paid 3 to 2."],
  poker: ["You get 5 cards. Hold the ones you want (click or keys 1 to 5), then Draw.",
    "You need at least a pair of jacks to win.",
    "The rarer the hand, the bigger the pay: up to ×800 for a royal flush."],
  mines: ["25 tiles with hidden mines. You choose how many.",
    "Every safe tile raises the payout. Cash out whenever you want.",
    "Hit a mine and the bet is lost."],
  crash: ["The multiplier climbs and can stop at any moment.",
    "Cash out before the crash: you win your bet × the multiplier.",
    "Auto: the game cashes out for you at the multiplier you set."],
};
RULES.pot = ["The big draw of the week. Add credits until Friday 15:00 (Paris), 10 to 5,000 at a time.",
  "Friday at 16:00 (Paris), one player is drawn and takes the whole pot.",
  "Your chance is your share of the pot. Deposits are final."];
const rulesFor = id => { $("#rules-btn").hidden = !RULES[id]; placeRules(); };
// keep the Rules pill glued to the left of the nav bar, whatever its width (above it on a phone)
function placeRules() {
  const nav = $("nav"), btn = $("#rules-btn"), mode = $("#mode");
  if (phone.matches) { for (const b of [$("#sound"), mode, btn]) b.style.left = b.style.bottom = ""; return; }
  {
    // sound then light/dark, to the right of the bar (above it on a phone)
    const n = nav.getBoundingClientRect(), pills = [$("#sound"), mode].filter(b => !b.hidden);
    const total = pills.reduce((a, b) => a + b.offsetWidth + 8, 4);
    const side = n.right + total <= innerWidth - 8;
    let x = side ? n.right + 12 : n.right - total + 12;
    for (const b of pills) {
      b.style.left = x + "px";
      b.style.bottom = (side ? innerHeight - n.bottom + (n.height - b.offsetHeight) / 2 : innerHeight - n.top + 8) + "px";
      x += b.offsetWidth + 8;
    }
  }
  {
    const r = nav.getBoundingClientRect(), w = btn.offsetWidth;
    const beside = r.left - w - 12 >= 8;
    btn.style.left = (beside ? r.left - w - 12 : r.left) + "px";
    btn.style.bottom = (beside ? innerHeight - r.bottom + (r.height - btn.offsetHeight) / 2 : innerHeight - r.top + 8) + "px";
  }
}
new ResizeObserver(placeRules).observe($("nav"));
addEventListener("resize", placeRules);
$("#rules").addEventListener("beforetoggle", e => {
  if (e.newState !== "open") return;
  const id = $(".game.active").id;
  $("#rules").innerHTML = `<h3>${$("#" + id).dataset.title}</h3><ol>${RULES[id].map(l => `<li>${l}</li>`).join("")}</ol>`;
});
rulesFor("slots");

(() => {
  const c = document.createElement("canvas"); c.width = c.height = 220;
  const ctx = c.getContext("2d"), img = ctx.createImageData(220, 220);
  for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255 | 0; img.data.set([v, v, v, 10], i); }
  ctx.putImageData(img, 0, 0);
  document.documentElement.style.setProperty("--grain", `url(${c.toDataURL()})`);
})();
function result(el, text, win) {
  el.textContent = text || " ";
  el.classList.toggle("win", !!win);
  if (text && !REDUCE) el.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 400, easing: "cubic-bezier(.22,1,.36,1)" });
}

/* ---------- Slots ---------- */
const SYM = { cherry: "♥", lemon: "♣", bell: "♠", star: "★", diamond: "♦", seven: "7", spark: "✻" };
const SYM_CLASS = { cherry: "red", diamond: "red", spark: "red", seven: "bx" };
const symHTML = k => `<div class="sym ${SYM_CLASS[k] || ""}">${SYM[k]}</div>`;
const slotBet = betbox("slots", 25);
const reels = $$(".reel");
const keys = Object.keys(SYM);
const rand = () => keys[Math.floor(Math.random() * keys.length)];
reels.forEach(r => r.innerHTML = `<div class="strip">${symHTML(rand())}</div>`);

const spinOnce = async () => {
  const free = (W?.boosts.free_spins || 0) > 0;
  const bet = slotBet();
  let r;
  busy = true; $("#spin").disabled = true;
  try { r = await api("/api/play/slots", free ? { free: true } : { bet }); }
  catch (e) { toast(`<b>!</b> ${e.message}`, true); busy = false; $("#spin").disabled = false; return null; }
  if (!r.free) setBalance(balance - bet);
  if (W) { if (r.free) W.boosts.free_spins--; spinLabel(); }
  result($("#slots-result"), "");
  $(".reels").classList.remove("won");
    await Promise.all(reels.map(async (reel, i) => {
    const n = 22 + i * 8, dur = 1400 + i * 500;
    const shownSyms = $$(".sym", reel);
    const current = (shownSyms[1] || shownSyms[0]).outerHTML.replace(" hit", "");
    const strip = document.createElement("div");
    strip.className = "strip";
    // the strip moves down: the result is on top, the shown symbol at the bottom
    strip.innerHTML = symHTML(rand()) + symHTML(r.reels[i]) + Array.from({ length: n }, () => symHTML(rand())).join("") + current;
    reel.replaceChildren(strip);
    const H = strip.firstElementChild.offsetHeight;
    const from = -(n + 2) * H, to = -H;
    reel.classList.add("spinning");
    if (REDUCE) { strip.style.transform = `translateY(${to}px)`; reel.classList.remove("spinning"); return; }
    setTimeout(() => reel.classList.remove("spinning"), dur * .8);
    setTimeout(sfx.clack, dur * .9);
    await strip.animate([
      { transform: `translateY(${from}px)`, easing: "cubic-bezier(.25,.1,.25,1)" },
      { transform: `translateY(${to + H * .18}px)`, offset: .9, easing: "cubic-bezier(.3,1.6,.5,1)" },
      { transform: `translateY(${to}px)` },
    ], { duration: dur, fill: "forwards" }).finished;
  }));
  if (r.jackpot_won) {
    $(".reels").classList.add("won");
    reels.forEach(reel => $$(".sym", reel)[1].classList.add("hit"));
    celebrate(r.payout, 3); sfx.jackpot();
    result($("#slots-result"), `Jackpot, +${fmt(r.payout)}`, true);
  } else if (r.payout > 0) {
    const real = r.multiplier > 1;
    if (real) {
      $(".reels").classList.add("won");
      reels.forEach(reel => $$(".sym", reel)[1].classList.add("hit"));
      celebrate(r.payout, r.multiplier >= 30 ? 2 : r.multiplier >= 8 || r.lucky ? 1 : 0);
      sfx.win(r.multiplier >= 30);
    }
    result($("#slots-result"), real ? `${r.label}, +${fmt(r.payout)}` : r.label, real);
  } else if (r.near_miss) {
    result($("#slots-result"), "So close"); sfx.near();
    if (!REDUCE) $(".reels").animate([{ transform: "translateX(0)" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "translateX(0)" }], { duration: 300, iterations: 2 });
  } else result($("#slots-result"), "Lost");
  setBalance(r.balance);
  busy = false; $("#spin").disabled = false;
  return r;
};
$("#spin").onclick = () => spinOnce();

// auto spins: stop on click, on game change, on a big win or when out of tokens
let autoOn = false;
const autoBtn = $("#auto");
function setAuto(on) {
  autoOn = on;
  autoBtn.setAttribute("aria-pressed", on);
  autoBtn.textContent = on ? "Stop" : "Auto";
}
autoBtn.onclick = async () => {
  if (autoOn) return setAuto(false);
  setAuto(true);
  while (autoOn) {
    const r = await spinOnce();
    if (!r || r.jackpot_won || r.multiplier >= 30) break;
    await sleep(r.payout > 0 ? 900 : 350);
  }
  setAuto(false);
};

/* ---------- Roulette ---------- */
const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const ORDER = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const STEP = 360 / 37;
const color = n => n === 0 ? "green" : REDS.has(n) ? "red" : "black";
const pt = (a, r) => [r * Math.sin(a * Math.PI / 180), -r * Math.cos(a * Math.PI / 180)];
const NS = "http://www.w3.org/2000/svg";
let rotorAngle = 0, ballAngle = 0;

(function buildWheel() {
  const svg = $("#wheel");
  let pockets = "", labels = "";
  ORDER.forEach((n, i) => {
    const a0 = i * STEP - STEP / 2, a1 = a0 + STEP;
    const [x0, y0] = pt(a0, 132), [x1, y1] = pt(a1, 132), [x2, y2] = pt(a1, 92), [x3, y3] = pt(a0, 92);
    pockets += `<path class="p-${color(n)}" d="M${x0},${y0} A132,132 0 0 1 ${x1},${y1} L${x2},${y2} A92,92 0 0 0 ${x3},${y3}Z"/>`;
    const [lx, ly] = pt(i * STEP, 118);
    labels += `<text x="${lx}" y="${ly}" transform="rotate(${i * STEP} ${lx} ${ly})">${n}</text>`;
  });
  let frets = "";
  for (let i = 0; i < 37; i++) { const [a, b] = pt(i * STEP - STEP / 2, 92), [c, d] = pt(i * STEP - STEP / 2, 104); frets += `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}"/>`; }
  let spokes = "";
  for (let i = 0; i < 4; i++) { const [a, b] = pt(i * 90 + 45, 80); spokes += `<line x1="0" y1="0" x2="${a}" y2="${b}"/>`; }
  svg.innerHTML = `
    <circle r="158" class="rim"/><circle r="146" class="track"/><circle r="134" class="rim-in"/>
    <g id="rotor">${pockets}<g class="frets">${frets}</g><g class="labels">${labels}</g>
      <circle r="92" class="cone"/><g class="spokes">${spokes}</g></g>
    <circle r="46" class="hub" id="hub"/><text class="hub-n" id="hub-n" y="2">–</text>
    <circle r="6" class="ball" id="ball" cx="0" cy="-140"/>`;
})();

function placeWheel(rot, ballA, ballR) {
  $("#rotor").setAttribute("transform", `rotate(${rot})`);
  const [x, y] = pt(ballA, ballR);
  const b = $("#ball"); b.setAttribute("cx", x); b.setAttribute("cy", y);
}
placeWheel(0, 0, 140);

// during a spin the wheel leaves its spot and fills the middle of the screen, then goes back
let wheelZoom = null;
async function zoomWheel(on) {
  if (REDUCE) return;
  const wheel = $("#wheel");
  if (on) {
    const r = wheel.getBoundingClientRect();
    if (!r.width) return;
    const s = Math.max(1, Math.min(innerWidth, innerHeight) * .82 / r.width);
    const dx = innerWidth / 2 - (r.left + r.width / 2), dy = innerHeight / 2 - (r.top + r.height / 2);
    const bd = document.createElement("div");
    bd.className = "wheel-backdrop";
    document.body.append(bd);
    requestAnimationFrame(() => bd.classList.add("on"));
    wheel.classList.add("zoomed");
    wheelZoom = wheel.animate([{ transform: "none" }, { transform: `translate(${dx}px,${dy}px) scale(${s})` }],
      { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
    return wheelZoom.finished;
  }
  if (!wheelZoom) return;
  const bd = $(".wheel-backdrop");
  bd?.classList.remove("on");
  wheelZoom.reverse();
  await wheelZoom.finished;
  wheelZoom.cancel(); wheelZoom = null;
  wheel.classList.remove("zoomed");
  bd?.remove();
}

function spinWheel(number) {
  const idx = ORDER.indexOf(number);
  const rot0 = rotorAngle, rot1 = rot0 + 360 * 2 + Math.random() * 360;
  const rel0 = ballAngle - rot0;
  let rel1 = idx * STEP;
  while (rel1 > rel0 - 360 * 5) rel1 -= 360;
  const D = 7000;
  return new Promise(done => {
    if (REDUCE) { rotorAngle = rot1; ballAngle = rot1 + rel1; placeWheel(rot1, ballAngle, 112); return done(); }
    const t0 = performance.now();
    let lastPocket = null;
    const frame = now => {
      const t = Math.min(1, (now - t0) / D);
      const rot = rot0 + (rot1 - rot0) * easeOut(t, 3);
      const k = Math.min(1, t / .78);
      const rel = rel0 + (rel1 - rel0) * easeOut(k, 2.6);
      // the ball rolls on the track, then drops and bounces into its pocket
      let r = 140;
      if (t > .55) {
        const d = Math.min(1, (t - .55) / .25);
        const bounce = Math.abs(Math.sin(d * Math.PI * 2.5)) * (1 - d) * 9;
        r = 140 - 28 * easeOut(d, 2) + bounce;
      }
      placeWheel(rot, rot + rel, r);
      const pocket = Math.floor(((rel % 360) + 360) % 360 / STEP + .5);
      if (pocket !== lastPocket && t < .8) { if (lastPocket !== null && t > .45) sfx.tick(); lastPocket = pocket; }
      if (t < 1) requestAnimationFrame(frame);
      else { rotorAngle = rot1 % 360; ballAngle = rotorAngle + idx * STEP; done(); }
    };
    requestAnimationFrame(frame);
  });
}

let chip = 25, bets = {}, lastBets = null;
function paintLast(list = []) {
  const el = $("#last-numbers"), key = list.join(",");
  if (el.dataset.k === key) return;
  el.dataset.k = key;
  el.innerHTML = list.map((n, i) => `<span class="ln ${color(n)}${i === 0 ? " first" : ""}">${n}</span>`).join("");
}
const board = $("#board");
const cell = (label, key, cls, style) => `<button class="cell ${cls}" data-key="${key}" style="${style}" aria-label="Bet on ${label}${cls === "red" ? " red" : cls === "black" ? " black" : ""}">${label}</button>`;
let html = cell("0", "number:0", "green", "grid-row:1/4;grid-column:1");
for (let col = 0; col < 12; col++) for (let row = 0; row < 3; row++) {
  const n = col * 3 + (3 - row);
  html += cell(n, `number:${n}`, color(n), `grid-row:${row + 1};grid-column:${col + 2};--o:${n}`);
}
[["1-12", "dozen:1"], ["13-24", "dozen:2"], ["25-36", "dozen:3"]].forEach(([l, k], i) =>
  html += cell(l, k, "out", `grid-row:4;grid-column:${2 + i * 4}/span 4;--o:${40 + i}`));
[["1-18", "low"], ["Even", "even"], ["Red", "red"], ["Black", "black"], ["Odd", "odd"], ["19-36", "high"]].forEach(([l, k], i) =>
  html += cell(l, k, "out", `grid-row:5;grid-column:${2 + i * 2}/span 2;--o:${50 + i}`));
board.innerHTML = html;

// chips grow tenfold with wealth so the biggest one always covers the minimum bet in one click
const CHIP_BASE = [5, 25, 100, 500, 1000];
let chipScale = 0, chipIdx = 1;
const short = v => v >= 1e6 ? v / 1e6 + "M" : v >= 1000 ? v / 1000 + "k" : v;
function paintChips() {
  const f = 10 ** Math.max(0, Math.ceil(Math.log10(minBet() / 1000)));
  if (f !== chipScale) {
    chipScale = f; chip = CHIP_BASE[chipIdx] * f;
    $("#roulette-chips").innerHTML = CHIP_BASE.map((v, i) => `<button class="chip${i === chipIdx ? " sel" : ""}" data-i="${i}" data-v="${v * f}">${short(v * f)}</button>`).join("");
  }
  $("#roulette-min").textContent = fmt(minBet());
  // a bet left below the minimum after the balance grew is raised to it, unless a round is in play
  if (!busy) for (const i of $$(".betbox input")) if ((parseInt(i.value) || 0) < minBet()) i.value = minBet();
}
paintChips();
$("#roulette-chips").onclick = e => {
  if (!e.target.dataset.v) return;
  chip = +e.target.dataset.v; chipIdx = +e.target.dataset.i;
  $$("#roulette-chips .chip").forEach(c => c.classList.toggle("sel", c === e.target));
};
function renderBets(changed) {
  $$(".cell", board).forEach(c => {
    $(".stack", c)?.remove();
    const v = bets[c.dataset.key];
    if (v) c.insertAdjacentHTML("beforeend", `<span class="stack${c.dataset.key === changed ? " pop" : ""}" aria-label="bet ${v}">${v >= 1000 ? (v / 1000).toFixed(v % 1000 ? 1 : 0) + "k" : v}</span>`);
  });
  $("#roulette-total").textContent = fmt(Object.values(bets).reduce((a, b) => a + b, 0));
}
board.onclick = e => { const c = e.target.closest(".cell"); if (!c || busy) return; bets[c.dataset.key] = (bets[c.dataset.key] || 0) + chip; renderBets(c.dataset.key); sfx.chip(); };
board.onkeydown = e => { if (e.key === "Delete" || e.key === "Backspace") board.oncontextmenu(e); };
board.oncontextmenu = e => {
  e.preventDefault();
  const c = e.target.closest(".cell"); if (!c || busy) return;
  const k = c.dataset.key; bets[k] = Math.max(0, (bets[k] || 0) - chip); if (!bets[k]) delete bets[k]; renderBets();
};
$("#roulette-clear").onclick = () => { if (!busy) { bets = {}; renderBets(); } };
$("#roulette-repeat").onclick = () => { if (!busy && lastBets) { bets = { ...lastBets }; renderBets(); } };

$("#roulette-spin").onclick = async () => {
  const list = Object.entries(bets).map(([k, amount]) => {
    const [type, value] = k.split(":");
    return value === undefined ? { type, amount } : { type, value: +value, amount };
  });
  if (!list.length) return toast("<b>!</b> Place at least one chip", true);
  const total = list.reduce((a, b) => a + b.amount, 0);
  if (total < minBet() && total <= balance) return toast(`<b>!</b> Minimum bet is ${fmt(minBet())}, 1% of your tokens`, true);
  let r;
  busy = true; $("#roulette-spin").disabled = true;
  try { r = await api("/api/play/roulette", { bets: list }); }
  catch (e) { toast(`<b>!</b> ${e.message}`, true); busy = false; $("#roulette-spin").disabled = false; return; }
  setBalance(balance - r.total);
  $$(".cell.hit").forEach(c => c.classList.remove("hit"));
  result($("#roulette-result"), "");
  $("#hub").setAttribute("class", "hub"); $("#hub-n").textContent = "";
  zoomWheel(true);
  await spinWheel(r.number);
  $("#hub").setAttribute("class", "hub " + r.color); $("#hub-n").textContent = r.number;
  await sleep(1300);
  await zoomWheel(false);
  $(`.cell[data-key="number:${r.number}"]`).classList.add("hit");
  const net = r.payout - r.total;
  const label = `${r.number} ${{ red: "red", black: "black", green: "zero" }[r.color]}`;
  const lost = r.refund ? `lost, ${fmt(r.refund)} back from insurance` : "lost";
  result($("#roulette-result"), `${label}, ${r.payout ? `+${fmt(r.payout)}` : lost}`, r.payout > 0);
  if (net > 0) { celebrate(r.payout, net >= r.total * 10 ? 2 : net >= r.total * 2 ? 1 : 0); sfx.win(net >= r.total * 10); }
  lastBets = { ...bets }; bets = {}; renderBets();
  if (W) paintLast([r.number, ...(W.roulette_last || [])].slice(0, 12));
  setBalance(r.balance);
  busy = false; $("#roulette-spin").disabled = false;
};

/* ---------- Blackjack ---------- */
const bjBet = betbox("blackjack", 50);
const SUITS = { S: "♠", H: "♥", D: "♦", C: "♣" };
const SUIT_NAME = { S: "spades", H: "hearts", D: "diamonds", C: "clubs" };
const cardHTML = ([r, s]) => r === "?" ? `<div class="card back" role="img" aria-label="Face-down card"></div>`
  : `<div class="card${"HD".includes(s) ? " red" : ""}" role="img" aria-label="${r} of ${SUIT_NAME[s]}"><div class="r" aria-hidden="true">${r}<br>${SUITS[s]}</div><div class="m" aria-hidden="true">${SUITS[s]}</div><div class="r br" aria-hidden="true">${r}<br>${SUITS[s]}</div></div>`;
let dealt = { player: 0, dealer: 0 };

function dealIn(el) {
  if (REDUCE) return;
  const r = $(".shoe").getBoundingClientRect(), box = el.getBoundingClientRect();
  const shoe = r.width ? r : { left: innerWidth, top: -box.height };
  const dx = shoe.left - box.left, dy = shoe.top - box.top;
  el.animate([
    { transform: `translate(${dx}px,${dy}px) rotate(-18deg) scale(.8)`, opacity: .6 },
    { transform: "none", opacity: 1 },
  ], { duration: 520, easing: "cubic-bezier(.22,1,.36,1)" });
}

async function flip(back, html) {
  if (REDUCE) { back.outerHTML = html; return; }
  await back.animate([{ transform: "rotateY(0)" }, { transform: "rotateY(90deg)" }], { duration: 180, easing: "ease-in" }).finished;
  back.insertAdjacentHTML("afterend", html);
  const card = back.nextElementSibling; back.remove();
  await card.animate([{ transform: "rotateY(-90deg)" }, { transform: "rotateY(0)" }], { duration: 220, easing: "ease-out" }).finished;
}

async function renderHand(id, cards, key) {
  const el = $(id);
  if (cards.length < dealt[key] || cards.length === 0) { el.innerHTML = ""; dealt[key] = 0; }
  const back = $(".card.back", el);
  if (back && cards[1] && cards[1][0] !== "?") await flip(back, cardHTML(cards[1]));
  for (let i = dealt[key]; i < cards.length; i++) {
    el.insertAdjacentHTML("beforeend", cardHTML(cards[i]));
    dealIn(el.lastElementChild); sfx.card();
    await sleep(320);
  }
  dealt[key] = cards.length;
}

function bjButtons(playing, canDouble, canSplit, offer) {
  $("#bj-split").classList.toggle("hidden", !playing || !canSplit || !!offer);
  $("#bj-insure").classList.toggle("hidden", !offer);
  $("#bj-decline").classList.toggle("hidden", !offer);
  if (offer) {
    $("#bj-insure").textContent = `Insurance (${fmt(Math.floor(offer / 2))})`;
    ["#bj-hit", "#bj-stand", "#bj-double", "#bj-deal"].forEach(x => $(x).classList.add("hidden"));
    $(".betbox[data-bet=blackjack]").style.visibility = "hidden";
    return;
  }
  $("#bj-deal").classList.toggle("hidden", playing);
  ["#bj-hit", "#bj-stand"].forEach(s => $(s).classList.toggle("hidden", !playing));
  $("#bj-double").classList.toggle("hidden", !playing || !canDouble);
  $(".betbox[data-bet=blackjack]").style.visibility = playing ? "hidden" : "visible";
}

const OUTCOME = { blackjack: "Blackjack", win: "Won", push: "Push, bet returned", lose: "Lost", bust: "Bust" };

async function bjShow(s, initial) {
  if (initial) {
    // first deal in casino order: player, dealer, player, dealer
    for (let i = 0; i < 2; i++) {
      await renderHand("#player-hand", s.player.slice(0, i + 1), "player");
      await renderHand("#dealer-hand", s.dealer.slice(0, i + 1).map((c, j) => j === 1 && !s.done ? ["?", "?"] : c), "dealer");
    }
  }
  if (s.hands && s.hands.length > 1) await renderSplit(s);
  else {
    await renderHand("#player-hand", s.player, "player");
    $("#player-total").textContent = s.player_total;
  }
  await renderHand("#dealer-hand", s.dealer, "dealer");
  $("#dealer-total").textContent = s.dealer_total;
  if (s.done) {
    const won = ["win", "blackjack"].includes(s.outcome);
    const net = s.payout - s.bet;
    const text = s.insured && s.dealer.length === 2 && s.dealer_total === 21 ? "Dealer blackjack, insurance pays you back"
      : s.hands.length > 1 ? `Two hands, ${net > 0 ? "+" : ""}${net ? fmt(net) : "bet returned"}`
      : `${OUTCOME[s.outcome]}${s.payout > s.bet ? `, +${fmt(s.payout)}` : ""}`;
    result($("#bj-result"), text, net > 0);
    if (won) { celebrate(s.payout, s.outcome === "blackjack" ? 1 : 0); sfx.win(s.outcome === "blackjack"); }
    bjButtons(false);
    setBalance(s.balance);
    busy = false;
  } else {
    result($("#bj-result"), s.can_insure ? "The dealer shows an ace" : "");
    bjButtons(true, s.can_double, s.can_split, s.can_insure ? s.bet : 0);
  }
}

async function bj(action) {
  if (action !== "state") busy = true;
  $$("#blackjack button").forEach(b => b.disabled = true);
  try {
    const body = { action };
    if (action === "deal") {
      body.bet = bjBet();
      $("#dealer-hand").innerHTML = $("#player-hand").innerHTML = "";
      $("#player-hand").classList.remove("split");
      dealt = { player: 0, dealer: 0 };
      $("#dealer-total").textContent = $("#player-total").textContent = "";
    }
    const s = await api("/api/play/blackjack", body);
    if (s.idle) { busy = false; return; }
    if (action === "deal") setBalance(balance - body.bet);
    if (["double", "split", "insure"].includes(action) && !s.done) setBalance(s.balance);
    if (action === "state") busy = true;
    await bjShow(s, action === "deal" || action === "state");
    if (action === "insure" && !s.done) result($("#bj-result"), "No blackjack, insurance lost");
    if (action === "state" && !s.done) busy = true;
  } catch (e) { toast(`<b>!</b> ${e.message}`, true); if (action === "deal") busy = false; }
  finally { $$("#blackjack button").forEach(b => b.disabled = false); }
}
$("#bj-deal").onclick = () => bj("deal");
$("#bj-hit").onclick = () => bj("hit");
$("#bj-stand").onclick = () => bj("stand");
$("#bj-double").onclick = () => bj("double");
$("#bj-split").onclick = () => bj("split");
$("#bj-insure").onclick = () => bj("insure");
$("#bj-decline").onclick = () => bj("decline");

// split hands: each hand has its cards, total and outcome
let splitDealt = [];
const HAND_OUTCOME = { win: "won", push: "push", lose: "lost", bust: "bust", blackjack: "blackjack" };
async function renderSplit(s) {
  const el = $("#player-hand");
  if (!el.classList.contains("split")) {
    el.classList.add("split");
    el.innerHTML = s.hands.map((_, i) => `<div class="hgroup" data-i="${i}"><div class="hcards"></div><span class="htot"></span></div>`).join("");
    splitDealt = s.hands.map(() => 0);
    $("#player-total").textContent = "";
  }
  for (const [i, hd] of s.hands.entries()) {
    const g = $(`.hgroup[data-i="${i}"]`, el), cards = $(".hcards", g);
    for (let k = splitDealt[i]; k < hd.cards.length; k++) {
      cards.insertAdjacentHTML("beforeend", cardHTML(hd.cards[k]));
      dealIn(cards.lastElementChild); sfx.card();
      await sleep(260);
    }
    splitDealt[i] = hd.cards.length;
    $(".htot", g).textContent = hd.outcome ? `${hd.total}, ${HAND_OUTCOME[hd.outcome]}` : hd.total;
    g.classList.toggle("active", !s.done && i === s.active);
  }
}

api("/api/shop").then(x => { SHOP = x; }).finally(() => poll().then(() => bj("state")));
// online, each poll is billed (free plan: 100k requests a day): a hidden tab asks nothing, a visible one every 5 s
setInterval(() => { if (!ONLINE || !document.hidden) poll(); }, ONLINE ? 5000 : 2000);
document.addEventListener("visibilitychange", () => { if (ONLINE && !document.hidden) poll(); });

// the address keeps the open game (#roulette, #maison…): reloads and direct links
function openFromHash() {
  const t = $(`.tab[data-game="${location.hash.slice(1)}"]`);
  if (t && !t.classList.contains("active")) t.click();
}
openFromHash();
addEventListener("hashchange", openFromHash);


/* ---------- Mines ---------- */
const minesBet = betbox("mines", 50);
const mgrid = $("#mines-grid");
let mCount = 3, MG = null;
const fmtMult = m => "×" + m.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
mgrid.innerHTML = Array.from({ length: 25 }, (_, i) => `<button class="mtile" data-i="${i}" aria-label="Case ${i + 1}"></button>`).join("");
$("#mines-count").innerHTML = [1, 3, 5, 10, 24].map(n => `<button class="chip${n === mCount ? " sel" : ""}" data-n="${n}">${n}</button>`).join("");
$("#mines-count").onclick = e => {
  const n = +e.target.dataset.n; if (!n || MG) return;
  mCount = n; $$("#mines-count .chip").forEach(c => c.classList.toggle("sel", c === e.target));
};

function minesPaint(g) {
  MG = g && !g.done && !g.idle ? g : null;
  const playing = !!MG;
  $("#mines-mult").textContent = fmtMult(g && !g.idle ? g.multiplier : 1);
  $("#mines-next").textContent = playing && g.next_multiplier ? `Next tile ${fmtMult(g.next_multiplier)}` : " ";
  const go = $("#mines-go");
  go.textContent = !playing ? "Play" : g.revealed.length ? `Cash out ${fmt(g.cashout)}` : "Cancel";
  $(".betbox[data-bet=mines]").style.visibility = playing ? "hidden" : "visible";
  $(".mines-count").classList.toggle("locked", playing);
  mgrid.classList.toggle("live", playing);
}

async function flipTile(t, cls, glyph) {
  if (!REDUCE) await t.animate([{ transform: "rotateY(0)" }, { transform: "rotateY(90deg)" }], { duration: 120, easing: "ease-in" }).finished;
  t.className = "mtile " + cls; t.textContent = glyph;
  if (!REDUCE) await t.animate([{ transform: "rotateY(-90deg)" }, { transform: "rotateY(0)" }], { duration: 160, easing: "ease-out" }).finished;
}

function resetTiles() { $$(".mtile", mgrid).forEach(t => { t.className = "mtile"; t.textContent = ""; t.setAttribute("aria-label", `Tile ${+t.dataset.i + 1}`); }); }

async function minesEnd(r) {
  const tiles = $$(".mtile", mgrid);
  for (const i of r.mines) {
    const t = tiles[i];
    t.setAttribute("aria-label", `Tile ${i + 1}, mine`);
    if (i === r.hit) continue;
    t.className = "mtile mine shown"; t.textContent = "●";
  }
  tiles.forEach(t => { if (!t.classList.contains("safe") && !t.classList.contains("mine")) t.classList.add("dim"); });
  const net = r.payout - r.bet;
  if (r.safe === false) { result($("#mines-result"), "Mine, lost"); }
  else {
    result($("#mines-result"), net > 0 ? `${fmtMult(r.multiplier)}, +${fmt(r.payout)}` : "Bet returned", net > 0);
    if (net > 0) { sfx.win(r.multiplier >= 5); celebrate(r.payout, r.multiplier >= 10 ? 2 : r.multiplier >= 3 ? 1 : 0); }
  }
  setBalance(r.balance);
  minesPaint(r);
}

$("#mines-go").onclick = async () => {
  if (busy) return;
  busy = true; $("#mines-go").disabled = true;
  try {
    if (!MG) {
      const r = await api("/api/play/mines", { action: "start", bet: minesBet(), mines: mCount });
      resetTiles(); result($("#mines-result"), "");
      setBalance(r.balance); sfx.chip();
      minesPaint(r);
    } else {
      await minesEnd(await api("/api/play/mines", { action: "cashout" }));
    }
  } catch (e) { toast(`<b>!</b> ${e.message}`, true); }
  busy = false; $("#mines-go").disabled = false;
};

mgrid.onclick = async e => {
  const t = e.target.closest(".mtile");
  if (!t || !MG || busy || t.classList.contains("safe")) return;
  busy = true;
  try {
    const r = await api("/api/play/mines", { action: "reveal", index: +t.dataset.i });
    if (r.safe) {
      await flipTile(t, "safe", "✻"); sfx.tick();
      t.setAttribute("aria-label", `Tile ${+t.dataset.i + 1}, safe`);
      if (r.done) await minesEnd(r); else minesPaint(r);
    } else {
      await flipTile(t, "mine hit", "●"); sfx.near();
      if (!REDUCE) mgrid.animate([{ transform: "translateX(0)" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "translateX(0)" }], { duration: 260, iterations: 2 });
      await minesEnd(r);
    }
  } catch (err) { toast(`<b>!</b> ${err.message}`, true); }
  busy = false;
};

api("/api/play/mines", { action: "state" }).then(g => {
  if (g.idle) return minesPaint(null);
  const tiles = $$(".mtile", mgrid);
  g.revealed.forEach(i => { tiles[i].className = "mtile safe"; tiles[i].textContent = "✻"; });
  mCount = g.mines_count;
  $$("#mines-count .chip").forEach(c => c.classList.toggle("sel", +c.dataset.n === mCount));
  minesPaint(g);
}).catch(() => {});

/* ---------- Crash ---------- */
const crashBet = betbox("crash", 50);
const CRASH_SPEED = 0.12;
const crashMult = t => Math.floor(Math.exp(CRASH_SPEED * Math.max(0, t)) * 100) / 100;
const cm = $("#crash-mult"), csvg = $("#crash-svg");
let CG = null, crashRaf = 0, crashPoll = 0, crashT0 = 0, lastTenth = 0;

let lastDraw = [0, 1];
function drawCurve(t, m, state) {
  lastDraw = [t, m, state];
  const W = csvg.clientWidth, H = csvg.clientHeight, pad = 8;
  const tMax = Math.max(8, t * 1.15), mMax = Math.max(2, m * 1.15);
  const pts = [];
  for (let i = 0; i <= 60; i++) {
    const ti = t * i / 60, mi = Math.exp(CRASH_SPEED * ti);
    pts.push(`${pad + ti / tMax * (W - 2 * pad)},${H - pad - (mi - 1) / (mMax - 1) * (H - 2 * pad)}`);
  }
  const last = pts[pts.length - 1].split(",");
  const cls = state === "crashed" ? "crashed" : state === "cashed" ? "cashed" : "";
  csvg.innerHTML = `<polyline class="curve ${cls}" points="${pts.join(" ")}"/>` +
    `<polygon class="area ${cls}" points="${pad},${H - pad} ${pts.join(" ")} ${last[0]},${H - pad}"/>` +
    `<circle class="tip ${cls}" cx="${last[0]}" cy="${last[1]}" r="6"/>`;
}

function crashPaint(text, state) {
  cm.textContent = text;
  cm.className = "crash-mult " + (state || "");
}

function crashStop() { cancelAnimationFrame(crashRaf); clearInterval(crashPoll); }

async function crashDone(r) {
  crashStop();
  CG = null;
  const t = Math.log(r.cashed_at || r.crash) / CRASH_SPEED;
  if (r.payout > 0) {
    crashPaint(fmtMult(r.cashed_at), "cashed");
    drawCurve(t, r.cashed_at, "cashed");
    result($("#crash-result"), `+${fmt(r.payout)} at ${fmtMult(r.cashed_at)}, crashed at ${fmtMult(r.crash)}`, true);
    sfx.win(r.cashed_at >= 5);
    celebrate(r.payout, r.cashed_at >= 10 ? 2 : r.cashed_at >= 3 ? 1 : 0);
  } else {
    crashPaint(fmtMult(r.crash), "crashed");
    drawCurve(Math.log(r.crash) / CRASH_SPEED, r.crash, "crashed");
    result($("#crash-result"), `Crashed at ${fmtMult(r.crash)}, lost`);
    sfx.clack(); sfx.near();
  }
  $("#crash-go").textContent = "Play";
  $(".betbox[data-bet=crash]").style.visibility = "visible";
  $("#crash-auto").disabled = false;
  busy = false;
  await poll();
}

function crashRun(g) {
  CG = g; busy = true;
  crashT0 = performance.now() - g.elapsed * 1000;
  lastTenth = Math.floor(g.multiplier * 10);
  $("#crash-go").textContent = "Cash out";
  $(".betbox[data-bet=crash]").style.visibility = "hidden";
  $("#crash-auto").disabled = true;
  result($("#crash-result"), g.auto ? `Auto cash-out at ${fmtMult(g.auto)}` : "");
  const frame = () => {
    if (!CG) return;
    const t = (performance.now() - crashT0) / 1000, m = crashMult(t);
    crashPaint(fmtMult(m), "live");
    $("#crash-go").textContent = `Cash out ${fmt(Math.floor(CG.bet * m))}`;
    drawCurve(t, m);
    if (Math.floor(m * 10) > lastTenth) { lastTenth = Math.floor(m * 10); sfx.tick(); }
    crashRaf = requestAnimationFrame(frame);
  };
  crashRaf = requestAnimationFrame(frame);
  crashPoll = setInterval(async () => {
    try { const r = await api("/api/play/crash", { action: "state" }); if (r.done) crashDone(r); } catch { }
  }, 250);
}

$("#crash-go").onclick = async () => {
  const go = $("#crash-go");
  go.disabled = true;
  try {
    if (!CG) {
      const raw = $("#crash-auto").value.replace(",", ".");
      const auto = raw ? Math.round(parseFloat(raw) * 100) / 100 : null;
      const r = await api("/api/play/crash", { action: "start", bet: crashBet(), auto });
      setBalance(r.balance); sfx.chip();
      crashRun(r);
    } else {
      const r = await api("/api/play/crash", { action: "cashout" });
      await crashDone(r);
    }
  } catch (e) { toast(`<b>!</b> ${e.message}`, true); }
  go.disabled = false;
};

function paintCrashLast(list = []) {
  const el = $("#crash-last"), key = list.join(",");
  if (el.dataset.k === key) return;
  el.dataset.k = key;
  el.innerHTML = list.map((m, i) => `<span class="ln cl ${m >= 2 ? "hi" : ""}${i === 0 ? " first" : ""}">${fmtMult(m)}</span>`).join("");
}

new ResizeObserver(() => drawCurve(...lastDraw)).observe(csvg);
api("/api/play/crash", { action: "state" }).then(g => { if (!g.idle && !g.done) crashRun(g); }).catch(() => {});

/* ---------- Video poker ---------- */
const pokerBet = betbox("poker", 25);
const PAY = [["royal", "Royal flush", 800], ["straight_flush", "Straight flush", 50], ["four", "Four of a kind", 25],
  ["full", "Full house", 9], ["flush", "Flush", 6], ["straight", "Straight", 4], ["three", "Three of a kind", 3],
  ["two_pair", "Two pair", 2], ["jacks", "Jacks or better", 1]];
const phand = $("#poker-hand");
let PG = null, held = new Set();
$("#poker-pay").innerHTML = PAY.map(([k, n, m]) => `<li data-k="${k}"><span>${n}</span><b>${m}</b></li>`).join("");
phand.innerHTML = Array.from({ length: 5 }, (_, i) => `<button class="pslot" data-i="${i}" aria-pressed="false"><div class="card back" role="img" aria-label="Face-down card"></div><span class="hold">Held</span></button>`).join("");

function payHighlight(key, done) {
  $$("#poker-pay li").forEach(li => { li.classList.toggle("on", li.dataset.k === key); li.classList.toggle("won", done && li.dataset.k === key); });
}

async function pokerCards(cards, which) {
  const slots = $$(".pslot", phand);
  for (const i of which) {
    const old = $(".card", slots[i]);
    if (old.classList.contains("back")) { old.outerHTML = cardHTML(cards[i]); if (!REDUCE) dealIn($(".card", slots[i])); }
    else await flip(old, cardHTML(cards[i]));
    sfx.card();
    await sleep(110);
  }
}

function pokerPaint() {
  const playing = !!PG;
  $("#poker-go").textContent = playing ? "Draw" : "Deal";
  $(".betbox[data-bet=poker]").style.visibility = playing ? "hidden" : "visible";
  phand.classList.toggle("live", playing);
  $$(".pslot", phand).forEach(b => { const on = held.has(+b.dataset.i); b.classList.toggle("held", on); b.setAttribute("aria-pressed", on); });
}

$("#poker-go").onclick = async () => {
  if (busy) return;
  busy = true; $("#poker-go").disabled = true;
  try {
    if (!PG) {
      const r = await api("/api/play/poker", { action: "deal", bet: pokerBet() });
      setBalance(r.balance); held = new Set(); result($("#poker-result"), "");
      $$(".pslot .card", phand).forEach(c => { c.outerHTML = `<div class="card back" role="img" aria-label="Face-down card"></div>`; });
      PG = r; pokerPaint();
      await pokerCards(r.cards, [0, 1, 2, 3, 4]);
      payHighlight(r.rank, false);
      result($("#poker-result"), r.rank_name || "Pick the cards to hold");
    } else {
      const r = await api("/api/play/poker", { action: "draw", hold: [...held] });
      PG = null;
      await pokerCards(r.cards, [0, 1, 2, 3, 4].filter(i => !held.has(i)));
      held = new Set(); pokerPaint();
      payHighlight(r.rank, true);
      if (r.payout > 0) {
        result($("#poker-result"), `${r.rank_name}, +${fmt(r.payout)}`, r.payout > r.bet);
        if (r.payout > r.bet) { sfx.win(r.payout >= r.bet * 25); celebrate(r.payout, r.payout >= r.bet * 25 ? 2 : r.payout >= r.bet * 6 ? 1 : 0); }
      } else result($("#poker-result"), "Nothing");
      setBalance(r.balance);
    }
  } catch (e) { toast(`<b>!</b> ${e.message}`, true); }
  busy = false; $("#poker-go").disabled = false;
};

phand.onclick = e => {
  const b = e.target.closest(".pslot");
  if (!b || !PG || busy) return;
  const i = +b.dataset.i;
  held.has(i) ? held.delete(i) : held.add(i);
  sfx.chip(); pokerPaint();
};

api("/api/play/poker", { action: "state" }).then(async g => {
  if (g.idle) return;
  PG = g; pokerPaint();
  $$(".pslot", phand).forEach((b, i) => { $(".card", b).outerHTML = cardHTML(g.cards[i]); });
  payHighlight(g.rank, false);
}).catch(() => {});

/* ================= The House ================= */
const RARITY_CLASS = { common: "r-commun", rare: "r-rare", epic: "r-epique", legendary: "r-legendaire" };
let pane = "boutique", shopCat = "boost", paneKey = "", prevRank = null, prevDone = null;

function spinLabel() {
  const n = W?.boosts.free_spins || 0;
  $("#spin").textContent = n > 0 ? `Free spin (${n})` : "Spin";
}

function claimable(w) {
  const m = w.missions.filter(x => !x.claimed && x.progress >= x.target).length;
  const bonus = !w.missions_bonus && w.missions.every(x => x.claimed) ? 1 : 0;
  const chests = Object.values(w.free_chests).reduce((a, b) => a + b, 0);
  return { missions: m + bonus, chests };
}

// a rank name styled by its tier: dull at the bottom, MEGA EPIC at the top
// the leaderboard keeps the rank each player had at their last update: names from the old 16-rank ladder
// are mapped to the new rank with the same AI points, until that player plays again
const OLD_RANKS = { "IA-Gambler I": 400, "IA-Gambler II": 600, "IA-Gambler III": 900, "IA-Silver-Gambler I": 1400,
  "IA-Silver-Gambler II": 2000, "IA-Silver-Gambler III": 3100, "IA-Gold-Gambler I": 4600, "IA-Gold-Gambler II": 6900,
  "IA-Gold-Gambler III": 10000, "IA-Platinum-Gambler I": 16000, "IA-Platinum-Gambler II": 24000, "IA-Platinum-Gambler III": 35000,
  "IA-Diamond-Gambler I": 53000, "IA-Diamond-Gambler II": 80000, "IA-Diamond-Gambler III": 120000 };
const rankIdx = name => {
  if (!SHOP) return -1;
  const i = SHOP.ranks.findIndex(r => r.name === name);
  if (i >= 0 || !(name in OLD_RANKS)) return i;
  return SHOP.ranks.reduce((k, r, j) => r.at <= OLD_RANKS[name] ? j : k, 0);
};
const rankName = (name, i = rankIdx(name)) => i < 0 ? esc(name) : `<span class="rk t${Math.floor(i / 10)}${i === 99 ? " r99" : ""}">${esc(SHOP.ranks[i].name)}</span>`;
const rankThemes = (from, to) => SHOP ? SHOP.catalog.filter(it => it.unlock !== undefined && it.unlock > from && it.unlock <= to) : [];

// the ladder ends above the nav bar, whatever the window height, so its last ranks stay reachable
function fitRanks() {
  const ol = $(".ranks"); if (!ol || !ol.offsetParent) return;
  const navTop = $("nav").getBoundingClientRect().top;
  const limit = Math.min(innerHeight, navTop > ol.getBoundingClientRect().top ? navTop : innerHeight) - 16;
  ol.style.maxHeight = Math.max(160, limit - ol.getBoundingClientRect().top) + "px";
}
addEventListener("resize", fitRanks);

function rankUp(from, to) {
  if (REDUCE || !SHOP) return;
  const tier = Math.floor(to / 10), gifts = rankThemes(from, to);
  const show = document.createElement("div");
  show.className = "rankup" + (tier >= 3 ? " big" : "") + (tier >= 6 ? " epic" : "") + (tier >= 8 ? " mega" : "");
  const label = to === 99 ? "THE FINAL RANK" : tier >= 8 ? "MEGA EPIC RANK" : tier >= 6 ? "Epic rank" : tier >= 3 ? "Rank up" : "New rank";
  show.innerHTML = `${tier >= 5 ? `<div class="flash"></div>` : ""}<div class="lbl">${label}</div>${rankName(SHOP.ranks[to].name, to)}
    ${gifts.length ? `<div class="gift">Theme unlocked: ${gifts.map(g => esc(g.name)).join(", ")}</div>` : ""}`;
  document.body.append(show);
  if (tier >= 8) { document.body.classList.add("ru-quake"); setTimeout(() => document.body.classList.remove("ru-quake"), 1600); }
  if (tier >= 2) confetti(tier >= 6 ? 120 : 50);
  if (tier >= 8) setTimeout(() => confetti(160), 1200);
  if (typeof sfx !== "undefined") sfx.win(tier >= 5);
  const stay = [2200, 2400, 2800, 3200, 3600, 4000, 4600, 5200, 6000, 7000][tier];
  setTimeout(() => { show.classList.add("out"); setTimeout(() => show.remove(), 600); }, stay);
}

function applyWallet(w) {
  W = w;
  applyTheme(w.equipped.theme);
  document.body.dataset.back = w.equipped.back;
  document.body.classList.toggle("rain", !!w.curses && w.curses.cloud_until > w.now);
  const screen = new Set((w.effects || []).filter(e => e.fx).map(e => e.fx));
  for (const fx of ["snow", "fog", "quake", "mono", "flip", "disco", "tiny"]) document.body.classList.toggle("fx-" + fx, screen.has(fx));
  const r = w.rank;
  countTo($("#jackpot"), w.jackpot);
  if (!busy) paintLast(w.roulette_last);
  if (!CG) paintCrashLast(w.crash_last);
  if (!busy) spinLabel();


  const c = claimable(w);
  const setBadge = (id, n) => { const el = $(id); el.textContent = n; el.classList.toggle("hidden", !n); };
  setBadge("#badge-missions", c.missions);
  setBadge("#badge-coffres", c.chests);
  setBadge("#badge-maison", c.missions + c.chests);

  if (prevRank !== null && r.index > prevRank) {
    rankUp(prevRank, r.index);
    const tierUp = Math.floor(r.index / 10) > Math.floor(prevRank / 10);
    toast(`<b>Rank ${esc(r.name)}</b> free House chest${tierUp ? " and Black chest" : ""}`);
  }
  prevRank = r.index;
  const done = w.missions.filter(x => x.progress >= x.target).map(x => x.id);
  if (prevDone && done.some(id => !prevDone.includes(id))) toast(`<b>Mission complete</b>`);
  prevDone = done;

  if ($("#maison").classList.contains("active") && paneKeyOf() !== paneKey && !$("#pane").contains(document.activeElement)) renderPane();
}

const MULT = () => W.price_mult || 1;
const priceOf = (p, floor = 0) => p ? Math.max(50, Math.round(p * Math.max(floor, MULT()) / 50) * 50) : p;
const chestPriceOf = p => priceOf(p, 1);
function itemState(it) {
  const owned = W.owned.includes(it.id);
  const cat = it.id.split(":")[0], name = it.id.split(":")[1];
  if (it.cat !== "boost" && owned) return W.equipped[cat] === name ? ["Equipped", "equipped", true] : ["Equip", "equip", false];
  if (it.unlock !== undefined) return [`Rank ${SHOP.ranks[it.unlock].name}`, "locked", true];
  if (it.price === null) return ["Chest only", "", true];
  if (W.rank.index < it.rank) return [`Rank ${SHOP.ranks[it.rank].name}`, "locked", true];
  const p = priceOf(it.price);
  return [`${fmt(p)} chips`, "buy", p > W.balance];
}

function preview(it) {
  if (it.cat === "theme") return `<div class="swatch" data-theme-preview="${it.id.split(":")[1]}"><i></i><i></i><i></i></div>`;
  if (it.cat === "back") return `<div class="mini-back" data-back-preview="${it.id.split(":")[1]}"></div>`;
  const active = (W.effects || []).filter(e => e.id === it.id && !e.by);
  const left = active.reduce((a, e) => a + (e.n || 0), 0), until = Math.max(0, ...active.map(e => e.until || 0));
  const badge = left ? `${left} left` : until ? `${Math.ceil((until - W.now) / 60)} min` : "";
  if (it.glyph) return `<div class="glyph">${esc(it.glyph)}${badge ? `<small>${badge}</small>` : ""}</div>`;
  return `<div class="glyph">${{ free10: "10", lucky: "♣", insurance: "½", claude2: "×2", free50: "50",
    "curse:jinx": "13", "curse:cloud": "☁\uFE0E", "curse:freeze": "❄\uFE0E", "curse:pickpocket": "%" }[it.id]}</div>`;
}

// what the House pane shows: it is redrawn only when this changes, never on a plain poll
const paneKeyOf = () => JSON.stringify([pane, shopCat, W.owned, W.equipped, W.missions, W.missions_bonus, W.free_chests, W.rank.index, W.balance >= 0, BOARD?.players.length, curseTarget, (W.effects || []).map(e => e.id + e.n), W.price_mult]);
let ranksShown = false;

function renderPane() {
  if (!W || !SHOP) return;
  const samePane = paneKey && JSON.parse(paneKey)[0] === pane;
  paneKey = paneKeyOf();
  $$(".sub").forEach(b => b.classList.toggle("active", b.dataset.pane === pane));
  const el = $("#pane");
  if (pane === "boutique" || pane === "collection" || pane === "themes") {
    shopCat = { boutique: "boost", collection: "back", themes: "theme" }[pane];
    const card = it => {
      const [label, act, dis] = itemState(it);
      return `<article class="item ${act}">${preview(it)}<h3>${it.name}</h3>${it.cat === "boost" || it.price === null ? `<p>${it.desc}</p>` : ""}
        <button class="${act === "buy" ? "primary" : "ghost"}" data-act="${act}" data-id="${it.id}" ${dis ? "disabled" : ""}>${label}</button></article>`;
    };
    const curses = shopCat === "boost" ? SHOP.catalog.filter(i => i.cat === "curse") : [];
    const rivals = curseRivals();
    if (!rivals.some(p => p.id === curseTarget)) curseTarget = null;
    const curseCard = it => {
      const locked = W.rank.index < it.rank;
      return `<article class="item curse">${preview(it)}<h3>${it.name}</h3><p>${it.desc}</p>
        <button class="${locked ? "ghost" : "primary"}" data-act="curse" data-id="${it.id}" ${locked || priceOf(it.price) > W.balance || !curseTarget ? "disabled" : ""}>${locked ? `Rank ${SHOP.ranks[it.rank].name}` : `${fmt(priceOf(it.price))} chips`}</button></article>`;
    };
    const rate = MULT() === 1 ? "" : `<p class="shop-rate muted">Today your balance sets prices to <b>×${MULT()}</b></p>`;
    el.innerHTML = rate + `<div class="items">${SHOP.catalog.filter(i => i.cat === shopCat).map(card).join("")}</div>`
      + (curses.length ? `<h3 class="shop-group">Curses</h3>
        <div class="targets" role="radiogroup" aria-label="Target">${rivals.length ? rivals.map(p => `<button class="chip-target ${p.id === curseTarget ? "on" : ""}" role="radio" aria-checked="${p.id === curseTarget}" data-target="${esc(p.id)}">${esc(p.pseudo)}</button>`).join("") : `<span class="muted">No one to curse yet</span>`}</div>
        <div class="items">${curses.map(curseCard).join("")}</div>` : "");
  } else if (pane === "coffres") {
    el.innerHTML = `<div class="chests">${Object.entries(SHOP.chests).map(([k, c]) => {
      const free = W.free_chests[k] || 0, locked = W.rank.index < c.rank && !free;
      return `<article class="chest chest-${k}"><div class="chest-head"><h3>${c.name}</h3><span class="label muted">${free ? `${free} free` : fmt(chestPriceOf(c.price))}</span></div>
        <ul class="odds">${c.odds.map(o => `<li><span class="dotr ${RARITY_CLASS[o.rarity]}"></span>${o.rarity[0].toUpperCase() + o.rarity.slice(1)}<span class="muted">${o.pct} %</span></li>`).join("")}</ul>
        <button class="primary" data-chest="${k}" ${locked || (!free && chestPriceOf(c.price) > W.balance) ? "disabled" : ""}>${locked ? `Rank ${SHOP.ranks[c.rank].name}` : free ? "Open, free" : "Open"}</button></article>`;
    }).join("")}</div>`;
  } else if (pane === "missions") {
    const all = W.missions.every(m => m.claimed);
    el.innerHTML = `<ul class="missions">${W.missions.map(m => {
      const done = m.progress >= m.target;
      return `<li class="${m.claimed ? "claimed" : done ? "done" : ""}"><div><b>${m.label}</b><div class="bar"><i style="width:${Math.min(100, m.progress / m.target * 100)}%"></i></div></div>
        <span class="muted">${fmt(m.progress)} / ${fmt(m.target)}</span>
        <button class="${done && !m.claimed ? "primary" : "ghost"}" data-claim="${m.id}" ${!done || m.claimed ? "disabled" : ""}>${m.claimed ? "Claimed" : `+${fmt(m.reward)}`}</button></li>`;
    }).join("")}
      <li class="bonus ${W.missions_bonus ? "claimed" : ""}"><div><b>Complete them all</b></div><span></span>
        <button class="${all && !W.missions_bonus ? "primary" : "ghost"}" data-claim="bonus" ${!all || W.missions_bonus ? "disabled" : ""}>${W.missions_bonus ? "Claimed" : "Chest"}</button></li></ul>`;
  } else if (pane === "compte") {
    renderAccount(el);
  } else {
    const unit = SHOP.rank_basis === "earned" ? " AI points" : " wagered";
    const gift = Object.fromEntries(SHOP.catalog.filter(it => it.unlock !== undefined).map(it => [it.unlock, it]));
    // centre on the current rank when the tab opens; a redraw while it is open keeps the scroll where it was
    const keep = samePane && ranksShown ? $(".ranks")?.scrollTop : null;
    el.innerHTML = `<ol class="ranks">${SHOP.ranks.map((r, i) => {
      const g = gift[i], cls = i === W.rank.index ? "current" : i < W.rank.index ? "past" : "locked";
      const head = i % 10 ? "" : `<li class="tier-head"><span>${esc((SHOP.tiers || [])[r.tier] || "")} tier</span><span>${i}–${i + 9}</span></li>`;
      return `${head}<li class="${cls}${g ? " unlock" : ""}">${rankName(r.name, i)}
        <span class="muted">${i ? fmt(r.at) + unit : "Start"}</span>
        ${g ? `<span class="reward" data-theme-preview="${g.id.split(":")[1]}"><i></i>${esc(g.name)} theme</span>` : `<span>AI +${r.claude_bonus}%</span>`}
        ${i === W.rank.index && W.rank.next ? `<div class="rank-progress"><div class="bar"><i style="width:${(W.rank.progress * 100).toFixed(1)}%"></i></div><span class="muted">${fmt(W.rank.next_at - W.rank.xp)} ${SHOP.rank_basis === "earned" ? "more AI points" : "more to wager"} for ${esc(W.rank.next)}</span></div>` : ""}</li>`;
    }).join("")}</ol>`;
    // centre the current rank inside the list only, never scroll the page around it
    requestAnimationFrame(() => {
      fitRanks();
      const ol = $(".ranks", el), cur = $("li.current", ol);
      if (keep !== null && keep !== undefined) ol.scrollTop = keep;
      else if (cur) ol.scrollTop = cur.offsetTop - ol.clientHeight / 2 + cur.offsetHeight / 2;
    });
    ranksShown = true;
  }
}

/* House: a pause-menu list on the left, a live preview of the selected entry on the right.
   Arrows move the cursor, Enter goes into the preview, Escape comes back to the list. */
const subs = () => $$(".sub").filter(b => !b.classList.contains("hidden"));
function selectSub(b, sound = true) {
  if (!b || b.classList.contains("sel")) return;
  $$(".sub").forEach(s => s.classList.toggle("sel", s === b));
  pane = b.dataset.pane;
  renderPane();
  if (sound) sfx.tick();
}
const enterPane = () => $("#pane").querySelector("button:not(:disabled), input, a[href]")?.focus();
$$(".sub").forEach(b => {
  b.setAttribute("role", "menuitem");
  b.onclick = () => { selectSub(b); enterPane(); };
  b.onmouseenter = () => selectSub(b);
  b.onfocus = () => selectSub(b);
});
document.addEventListener("keydown", e => {
  if (!$("#maison").classList.contains("active") || $("#opening:not(.hidden)") || document.querySelector(":popover-open")) return;
  if (e.key === "Escape" && $("#pane").contains(e.target)) { e.preventDefault(); $(".sub.sel")?.focus(); return; }
  if (!e.target.classList?.contains("sub") || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
  e.preventDefault();
  const list = subs(), i = list.findIndex(b => b.classList.contains("sel"));
  list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length].focus();
});
document.querySelector('.tab[data-game="maison"]').addEventListener("click", () => {
  $$(".sub").forEach(s => s.classList.toggle("sel", s.dataset.pane === pane));
  renderPane();
});

$("#pane").addEventListener("click", async e => {
  const t = e.target.closest("button");
  if (!t || t.disabled) return;
  if (t.dataset.cat) { shopCat = t.dataset.cat; return renderPane(); }
  if (t.dataset.target) { curseTarget = curseTarget === t.dataset.target ? null : t.dataset.target; sfx.tick(); const y = $("#pane").scrollTop; renderPane(); $("#pane").scrollTop = y; return; }
  try {
    if (t.dataset.act === "buy") {
      const it = SHOP.catalog.find(i => i.id === t.dataset.id);
      const r = await api("/api/shop/buy", { id: it.id });
      setBalance(r.balance);
      toast(`<b>${it.name}</b> ${it.cat === "boost" ? "activated" : "added to your collection"}`);
      if (!REDUCE) celebrate(0, 0, it.name);
    } else if (t.dataset.act === "curse") {
      const it = SHOP.catalog.find(i => i.id === t.dataset.id);
      const who = esc(curseRivals().find(p => p.id === curseTarget)?.pseudo || "");
      if (it.consent && !(await confirmCurse(it, who))) return;
      const r = await api("/api/shop/curse", { id: it.id, target: curseTarget, consent: it.consent ? true : undefined });
      setBalance(r.balance);
      toast(`<b>${it.name}</b> on ${who}${r.stolen ? `, +${fmt(r.stolen)}` : ""}`);
      sfx.tick();
    } else if (t.dataset.act === "equip") {
      await api("/api/shop/equip", { id: t.dataset.id });
    } else if (t.dataset.claim) {
      const r = await api("/api/missions/claim", { id: t.dataset.claim });
      setBalance(r.balance);
      celebrate(0, 1, t.dataset.claim === "bonus" ? "Free chest" : "Mission");
    } else if (t.dataset.chest) {
      return openChest(t.dataset.chest);
    }
  } catch (err) { toast(`<b>!</b> ${err.message}`, true); }
  await poll(); renderPane();
});

/* ---------- Account (online version) ---------- */
let setupCmd = null, inviteUrl = null;
const copyBox = (id, text) => `<div class="copybox"><code id="${id}">${esc(text)}</code><button class="mini" data-copy="${id}">Copy</button></div>`;
function renderAccount(el) {
  el.innerHTML = `<div class="account">
    <section class="account-head"><h3>${esc(ME.pseudo)}</h3>
      <div class="row"><button class="ghost" data-acc="rename">Change nickname</button><button class="ghost" data-acc="logout">Sign out</button><button class="ghost danger" data-acc="delete">Delete my account</button></div></section>
    <section><h3>Plug in your AI</h3>
      ${setupCmd
        ? `${copyBox("acc-cmd", setupCmd)}<p class="muted small">Paste it in a terminal. Valid 15 minutes.</p>`
        : `<button class="primary" data-acc="setup">Plug in my AI</button>`}
    </section>
    ${ME.admin ? `<section><h3>Invite a colleague</h3>
      ${inviteUrl
        ? `${copyBox("acc-inv", inviteUrl.url)}<div class="row"><button class="ghost" data-acc="invite">Personal link</button><button class="ghost" data-acc="invite-group">Team link</button></div>`
        : `<div class="row"><button class="primary" data-acc="invite">Personal link</button><button class="ghost" data-acc="invite-group">Team link (20 people)</button></div>`}
    </section>` : ""}
  </div>`;
}

$("#pane").addEventListener("click", async e => {
  const t = e.target.closest("[data-copy],[data-acc]");
  if (!t) return;
  e.stopImmediatePropagation();
  try {
    if (t.dataset.copy) {
      await navigator.clipboard.writeText($("#" + t.dataset.copy).textContent);
      t.textContent = "Copied";
      return;
    }
    if (t.dataset.acc === "setup") {
      const { code } = await api("/api/setup-code", {});
      setupCmd = `curl -fsSL ${location.origin}/hook.py | python3 - setup ${code}`;
      return renderAccount($("#pane"));
    }
    if (t.dataset.acc === "invite" || t.dataset.acc === "invite-group") {
      const group = t.dataset.acc === "invite-group";
      inviteUrl = { url: (await api("/api/invite", { group })).url, group };
      return renderAccount($("#pane"));
    }
    if (t.dataset.acc === "rename") {
      const typed = prompt("New nickname (2 to 20 characters: letters, digits, space, dot, dash). Your password does not change.", ME.pseudo);
      if (typed === null || typed.trim() === ME.pseudo) return;
      ME.pseudo = (await api("/api/account/rename", { pseudo: typed.trim() })).pseudo;
      toast(`You are now <b>${esc(ME.pseudo)}</b>`);
      return renderAccount($("#pane"));
    }
    if (t.dataset.acc === "logout") {
      await api("/api/logout", {});
      return location.reload();
    }
    if (t.dataset.acc === "delete") {
      const typed = prompt(`Your whole account will be erased: balance, items, history, leaderboard spot. Type your nickname (${ME.pseudo}) to confirm.`);
      if (typed === null) return;
      await api("/api/account/delete", { confirm: typed.trim() });
      return location.reload();
    }
  } catch (err) { toast(`<b>!</b> ${esc(err.message)}`, true); }
}, true);

/* ---------- Live leaderboard (online version) ---------- */
const GAME_NAME = { slots: "on the slots", roulette: "at roulette", blackjack: "at blackjack", poker: "at poker",
  mines: "at Mines", crash: "at Crash", "shop/chest": "in a chest", pot: "from the weekly pot" };

/* ---------- Weekly pot ---------- */
let POT = null;
const pad = n => String(n).padStart(2, "0");
const SLICE = ["#b5121b", "#1d1d1b", "#c99a2e", "#2f5d50", "#3a5a8c", "#7a3b69", "#a0522d", "#6b5b4b"];

function tick() {
  if (!POT) return;
  const now = Date.now() / 1000;
  const left = t => { const s = Math.max(0, Math.floor(t - now)), d = Math.floor(s / 86400);
    return `${d ? d + "d " : ""}${pad(Math.floor(s % 86400 / 3600))}:${pad(Math.floor(s % 3600 / 60))}:${pad(s % 60)}`; };
  const open = now < POT.closes_at;
  $("#pot-when").textContent = open ? `Bets close in ${left(POT.closes_at)}` : now < POT.draw_at ? `Draw in ${left(POT.draw_at)}` : "Drawing…";
  $("#pot-form").classList.toggle("closed", !open);
  $("#pot-amount").disabled = $("#pot-form button").disabled = !open;
  $("#pot-amount").placeholder = open ? "Your credits" : "Closed until the draw";
}
setInterval(tick, 1000);

function drawWheel(pot) {
  const r = 80, C = 2 * Math.PI * r;
  let at = 0;
  $("#pot-wheel").innerHTML = `<circle cx="100" cy="100" r="${r}" fill="none" stroke="var(--line)" stroke-width="22"/>` +
    pot.entries.map((e, i) => {
      const len = e.amount / pot.total * C;
      const arc = `<circle cx="100" cy="100" r="${r}" fill="none" stroke="${SLICE[i % SLICE.length]}" stroke-width="22"
        stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-at}"><title>${esc(e.pseudo)}</title></circle>`;
      at += len;
      return arc;
    }).join("");
  $("#pot-total").textContent = fmt(pot.total);
  $("#pot-legend").innerHTML = pot.entries.length
    ? pot.entries.map((e, i) => `<li class="${ME && e.id === ME.id ? "me" : ""}">
      <i style="background:${SLICE[i % SLICE.length]}"></i><b>${esc(e.pseudo)}</b>${Math.round(e.amount * 100 / pot.total)}%</li>`).join("")
    : pot.last ? `<li>Last winner: <b>${esc(pot.last.pseudo)}</b> took ${fmt(pot.last.amount)}</li>` : `<li class="muted">Nobody in yet. Be the first.</li>`;
}

// the live draw: the wheel spins and stops with the winner's slice under the pointer
let spinning = false;
function spinTo(before, last, after) {
  const i = before.entries.findIndex(e => e.pseudo === last.pseudo);
  if (i < 0 || REDUCE) { drawWheel(after); celebrate(last.amount, 3, `${last.pseudo} wins ${fmt(last.amount)}`, "pot"); return; }
  spinning = true;
  const start = before.entries.slice(0, i).reduce((a, e) => a + e.amount, 0);
  const mid = (start + before.entries[i].amount / 2) / before.total * 360;
  const el = $("#pot-spin");
  el.style.animation = "none";
  el.animate([{ transform: "rotate(0deg)" }, { transform: `rotate(${5 * 360 + 360 - mid}deg)` }],
    { duration: 7000, easing: "cubic-bezier(.12,.8,.2,1)", fill: "forwards" }).onfinish = () => {
    celebrate(last.amount, 3, `${last.pseudo} wins ${fmt(last.amount)}`, "pot");
    setTimeout(() => {
      el.getAnimations().forEach(a => a.cancel());
      el.style.animation = "";
      spinning = false;
      drawWheel(POT);
    }, 5000);
  };
}

function renderPot(pot) {
  if (!pot) return;
  const before = POT;
  POT = pot;
  tick();
  const drawn = before && pot.last && before.entries.length && (!before.last || before.last.ts !== pot.last.ts);
  if (drawn && $("#pot").classList.contains("active")) return spinTo(before, pot.last, pot);
  if (!spinning) drawWheel(pot);
}

$("#pot-form").addEventListener("submit", async e => {
  e.preventDefault();
  const amount = Number($("#pot-amount").value);
  try {
    const r = await api("/api/pot/deposit", { amount });
    renderPot(r.pot);
    $("#pot-amount").value = "";
    toast(`<b>${fmt(amount)}</b> in the pot. See you Friday at 16:00!`);
    await poll();
  } catch (err) { toast(`<b>!</b> ${esc(err.message)}`, true); }
});

let lastFeed = null;

let BOARD = null, curseTarget = null;

// a curse on someone's AI opens a confirmation: the box must be ticked before "Cast it" wakes up
function confirmCurse(it, who) {
  const d = $("#confirm"), box = $("#confirm-box"), ok = $("#confirm-ok");
  $("#confirm-glyph").innerHTML = preview(it).replace(/^<div class="glyph">|<\/div>$/g, "");
  $("#confirm-title").textContent = it.name;
  $("#confirm-text").innerHTML = `${curseTarget === "me" ? "On yourself" : `On ${who}`}: ${esc(it.desc)}`;
  $("#confirm-price").textContent = `${fmt(priceOf(it.price))} chips`;
  box.checked = false; ok.disabled = true;
  box.onchange = () => { ok.disabled = !box.checked; sfx.tick(); };
  d.showModal();
  return new Promise(res => { d.onclose = () => res(d.returnValue === "ok" && box.checked); });
}
// alone on the local casino, the only target is yourself, to see what a curse does
const curseRivals = () => ONLINE ? (BOARD?.players || []).filter(p => !ME || p.id !== ME.id) : [{ id: "me", pseudo: "Me" }];
function renderBoard(b) {
  BOARD = b;
  $("#lboard").innerHTML = b.players.map((p, i) => `<li class="${ME && p.id === ME.id ? "me" : ""}">
    <span class="pos">${i + 1}</span><span class="who"><b>${esc(p.pseudo)}</b><span class="muted">${rankName(p.rank)}</span></span>
    <span class="bal">${fmt(p.balance)}</span></li>`).join("");
  $("#feed").innerHTML = b.feed.length ? b.feed.map(f => `<li><b>${esc(f.pseudo)}</b> +${fmt(f.amount)} ${GAME_NAME[f.game] || ""}
    <span class="muted">${new Date(f.ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span></li>`).join("")
    : `<li class="muted">Nobody has won big yet.</li>`;
  renderPot(b.pot);
  const top = b.feed[0];
  if (top && lastFeed !== null && top.ts > lastFeed && top.pseudo !== ME?.pseudo) {
    toast(`<b>${esc(top.pseudo)}</b> just won ${fmt(top.amount)} ${GAME_NAME[top.game] || ""}`);
  }
  if (top) lastFeed = Math.max(lastFeed ?? 0, top.ts);
  else lastFeed ??= 0;
}

function live(delay = 1000) {
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/live`);
  let ping;
  ws.onopen = () => { delay = 1000; ping = setInterval(() => ws.send("ping"), 30000); };
  // during a chest opening the leaderboard waits: it would show the new balance and the big win
  ws.onmessage = e => {
    if (e.data === "pong") return;
    const b = JSON.parse(e.data);
    if (chestOpening) heldBoard = b; else renderBoard(b);
  };
  // reconnect with growing delay, capped at 30 s
  ws.onclose = () => { clearInterval(ping); setTimeout(() => live(Math.min(delay * 2, 30000)), delay); };
}
if (ONLINE) live();

/* ---------- Chest opening ---------- */
let currentChest = null, chestOpening = false, heldBoard = null;
async function openChest(kind) {
  currentChest = kind;
  const ov = $("#opening"), tape = $("#tape");
  let r;
  // busy before the request: a wallet poll landing meanwhile would show the winnings early
  busy = chestOpening = true;
  try { r = await api("/api/shop/chest", { chest: kind }); }
  catch (e) { busy = chestOpening = false; return toast(`<b>!</b> ${e.message}`, true); }
  setBalance(r.balance - (r.reward.amount || 0));
  ov.classList.remove("hidden");
  $("#op-title").textContent = SHOP.chests[kind].name;
  $("#reveal").textContent = " "; $("#reveal").className = "reveal";
  $$(".op-actions button").forEach(b => b.disabled = true);
  const total = r.weights.reduce((a, b) => a + b, 0);
  const pick = () => { let x = Math.random() * total; for (let i = 0; i < r.pool.length; i++) { x -= r.weights[i]; if (x < 0) return r.pool[i]; } return r.pool[0]; };
  const WIN = 52;
  const tiles = Array.from({ length: WIN + 6 }, (_, i) => i === WIN ? r.reward : pick());
  tape.innerHTML = tiles.map(t => `<div class="tile ${RARITY_CLASS[t.rarity]}"><span>${t.label}</span><small>${t.rarity}</small></div>`).join("");
  const tile = tape.firstElementChild, step = tile.offsetWidth + 8;
  const win = $(".window").clientWidth;
  const target = -(WIN * step + tile.offsetWidth / 2 - win / 2) + (Math.random() - .5) * (tile.offsetWidth * .7);
  if (REDUCE) tape.style.transform = `translateX(${target}px)`;
  else {
    const anim = tape.animate([{ transform: "translateX(0)" }, { transform: `translateX(${target}px)` }],
      { duration: 6500, easing: "cubic-bezier(.06,.75,.12,1)", fill: "forwards" });
    let lastTile = 0;
    const tickLoop = () => {
      const x = new DOMMatrix(getComputedStyle(tape).transform).m41;
      const idx = Math.floor((win / 2 - x) / step);
      if (idx !== lastTile) { sfx.tick(); lastTile = idx; }
      if (anim.playState === "running") requestAnimationFrame(tickLoop);
    };
    requestAnimationFrame(tickLoop);
    await anim.finished;
  }
  tape.children[WIN].classList.add("won");
  chestOpening = false;
  setBalance(r.balance);
  if (heldBoard) { renderBoard(heldBoard); heldBoard = null; }
  const rv = $("#reveal");
  rv.textContent = r.reward.label; rv.className = "reveal " + RARITY_CLASS[r.reward.rarity];
  if (!REDUCE) rv.animate([{ transform: "scale(.6)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], { duration: 500, easing: "cubic-bezier(.3,1.6,.5,1)" });
  celebrate(0, { common: -1, rare: 0, epic: 1, legendary: 3 }[r.reward.rarity] ?? 0, r.reward.label);
  if (r.reward.rarity === "legendary") sfx.jackpot(); else if (r.reward.rarity !== "common") sfx.win(r.reward.rarity === "epic");
  await poll();
  const c = SHOP.chests[kind], free = W.free_chests[kind] || 0;
  $("#op-again").textContent = free ? "Open the next one" : `Open another (${fmt(chestPriceOf(c.price))})`;
  $("#op-again").disabled = !free && chestPriceOf(c.price) > balance;
  $("#op-close").disabled = false;
  busy = false;
  ($("#op-again").disabled ? $("#op-close") : $("#op-again")).focus();
}
$("#op-close").onclick = () => { $("#opening").classList.add("hidden"); renderPane(); $(".sub.sel")?.focus(); };
$("#op-again").onclick = () => openChest(currentChest);
document.addEventListener("keydown", e => { if (e.key === "Escape" && !busy) $("#op-close").click(); });


/* ---------- Raccourcis clavier ---------- */
document.addEventListener("keydown", e => {
  if (e.target.matches("input, textarea") || e.ctrlKey || e.metaKey || e.altKey) return;
  const game = $(".game.active")?.id;
  const press = sel => { const b = $(sel); if (b && !b.disabled && !b.classList.contains("hidden")) { e.preventDefault(); b.click(); } };
  if (!$("#opening").classList.contains("hidden")) { if (e.code === "Space" || e.key === "Enter") press("#op-again"); return; }
  if (e.code === "Space") {
    if (e.target.closest("button")) return;
    press({ slots: "#spin", roulette: "#roulette-spin", mines: "#mines-go", crash: "#crash-go", poker: "#poker-go", blackjack: $("#bj-deal").classList.contains("hidden") ? "#bj-stand" : "#bj-deal" }[game]);
  }
  if (game === "poker" && /^[1-5]$/.test(e.key)) press(`.pslot[data-i="${+e.key - 1}"]`);
  if (game === "blackjack") {
    const k = e.key.toLowerCase();
    if (k === "h") press("#bj-hit");
    if (k === "s") press("#bj-stand");
    if (k === "d") press("#bj-double");
    if (k === "p") press("#bj-split");
  }
});

// after accepting an invite, land straight on the Account pane to plug in the AI
if (ONLINE && location.hash === "#compte") {
  pane = "compte";
  location.hash = "maison";
}

/* ---------- Phone: one "Games" sheet instead of nine tabs ---------- */
const menu = $("#games-menu"), gamesBtn = $(".games-btn");
const otherTabs = ["pot", "classement", "maison"];
$$(".tab[data-game]").filter(t => !otherTabs.includes(t.dataset.game)).forEach(tab => {
  tab.classList.add("is-game");
  const item = document.createElement("button");
  item.className = "ghost";
  item.textContent = tab.textContent;
  item.dataset.open = tab.dataset.game;
  item.onclick = () => { menu.hidePopover(); tab.click(); };
  $(".games-list").append(item);
});
// the "Games" entry and the sheet follow whichever tab is active, however it was opened
function markGame() {
  const id = $(".tab.active[data-game]").dataset.game;
  gamesBtn.classList.toggle("active", !otherTabs.includes(id));
  $$(".games-list button").forEach(b => b.setAttribute("aria-current", b.dataset.open === id));
}
new MutationObserver(markGame).observe($("nav"), { subtree: true, attributeFilter: ["class"] });
markGame();
// on a phone, Rules sit next to the title, sound and light/dark inside the sheet
function arrange() {
  if (phone.matches) {
    $(".hero").insertBefore($("#rules-btn"), $(".balance"));
    $(".games-tools").append($("#sound"), $("#mode"));
  } else {
    if (menu.matches(":popover-open")) menu.hidePopover();
    menu.after($("#rules-btn"), $("#sound"), $("#mode"));
  }
  placeRules();
}
phone.addEventListener("change", arrange);
arrange();
