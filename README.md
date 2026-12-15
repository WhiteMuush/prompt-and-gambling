![Prompt & Gambling](docs/media/banner.png)

<p align="center">
  <b>Your AI writes the code. You hit the tables.</b><br>
  A casino that runs on your prompts: every answer from your AI drops chips in your wallet.<br><br>
  <a href="https://whitemuush.github.io/prompt-and-gambling/"><b>▶ Play the demo</b></a> &nbsp;|&nbsp; <a href="#-insert-coin">Install</a> &nbsp;|&nbsp; <a href="docs/GUIDE.md">Full guide</a> &nbsp;|&nbsp; <a href="#-play-with-your-team">Host it for your team</a>
</p>

<p align="center">
  <img src="docs/media/hero.gif" width="88%" alt="The casino opens, then a spin on the slot machine">
</p>

> 🎲 **Play money only.** No real money goes in or out: nothing to buy, nothing to cash out, no prizes.
> It's a leaderboard game between colleagues, not gambling.

## 🎮 How it plays

1. **You prompt.** Claude Code or OpenCode works on your refactor, as usual.
2. **Chips drop in.** Every finished answer and every tool your AI uses pays you, live.
3. **You play.** Six tables, all in your browser, all drawn on the server.
4. **You climb.** 100 ranks, 10 tiers, a chest at every step and a new theme at every tier.
5. **You brag.** Friday comes, and the leaderboard tells everyone who prompted the hardest.

Your balance and rank sit in your Claude Code status line: `🎰 184,250 Ruby Raider`

## 🪙 Earn while you prompt

| Your AI... | Solo | Online |
|---|---|---|
| finishes an answer | **+25** chips | **+25** (once a minute at most) |
| uses a tool (edit, search, run...) | **+5** chips | **+2** (once every 30 s at most) |
| is used for the first time today | daily bonus, **150 to 3,120** by rank | same |

Your rank boosts every AI gain, up to **+74 %**.
Online, the server sets the pace and AI earnings stop at **1,500 a day**: a script spamming fake events never beats an honest heavy user.

## 🎰 Six tables

<table>
<tr>
<td width="50%"><img src="docs/media/slots.gif" alt="Slot machine, triple clubs"><br>
<b>Slots.</b> Three reels, a progressive jackpot fed by every spin, triples up to ×777. Auto mode for the lazy.</td>
<td width="50%"><img src="docs/media/roulette.gif" alt="Roulette, the wheel zooms in and the ball lands on 21"><br>
<b>Roulette.</b> European, single zero. Stack chips on numbers, colors and dozens, then follow the ball.</td>
</tr>
<tr>
<td><img src="docs/media/blackjack.gif" alt="Blackjack, a win at 21"><br>
<b>Blackjack.</b> Six decks, split, double, insurance. Blackjack pays 3 to 2.</td>
<td><img src="docs/media/crash.gif" alt="Crash, the multiplier climbs to ×3 and cashes out"><br>
<b>Crash.</b> The multiplier climbs... and climbs. Cash out before it crashes, or set an auto cash-out.</td>
</tr>
<tr>
<td><img src="docs/media/poker.png" alt="Video poker hand"><br>
<b>Video poker.</b> Jacks or Better. Hold, draw, and dream of the royal flush at ×800.</td>
<td><img src="docs/media/mines.png" alt="Mines grid with four safe tiles"><br>
<b>Mines.</b> 25 tiles, you pick the danger. Every safe tile raises the payout. Cash out or push your luck.</td>
</tr>
</table>

There is no maximum bet. The minimum is **1 % of your balance**: the richer you get, the bolder you play.

Every table has a **Rules** button (three plain lines, no casino jargon).
Every draw happens on the server with a cryptographic RNG: there is nothing to tweak in the page.

## 📈 100 ranks to climb

<table>
<tr>
<td width="50%"><img src="docs/media/rankup.gif" alt="Epic rank up to Sapphire Squire, Sapphire theme unlocked"></td>
<td width="50%"><img src="docs/media/ranks.png" alt="The ranks ladder, Ruby tier"></td>
</tr>
</table>

From **Looser** to **The House Itself**, across 10 tiers. The higher you go, the louder the show:
plain names at the bottom, glowing ones in the middle, and a full-screen celebration when you reach a new tier.

| Tier | Ranks | Unlocks |
|---|---|---|
| Dirt | 1 to 10 | Midnight theme (rank 5) |
| Bronze, Silver, Gold | 11 to 40 | Copper, Felt, Velvet |
| Platinum, Ruby, Sapphire | 41 to 70 | Platinum, Ruby, Sapphire |
| Emerald, Diamond, Mythic | 71 to 100 | Emerald, Diamond, Mythic, and The House at the very top |

- Every new rank gives a **House chest**.
- Every new tier gives a **Black chest** too.
- A rank never pays twice.

Solo, ranks follow how much you bet. Online, they follow the points your AI earned, so replaying games cannot farm them.

## 🎨 Themes you earn, not buy

![Ruby, Sapphire, Mythic and The House themes on the roulette table](docs/media/themes.png)

Each tier unlocks its own theme, and the last ones come alive:
a slow red glow for Ruby, waves of light for Sapphire, falling stars for Mythic, a golden shimmer for The House.
Card backs, on the other hand, are sold in the shop.

## 🏠 The House

Chips are meant to be spent.

<p align="center">
  <img src="docs/media/chest.gif" width="88%" alt="Opening a House chest: the reel spins and lands on ten free spins">
</p>

<table>
<tr>
<td width="50%"><img src="docs/media/missions.png" alt="Daily missions"><br>
<b>Daily missions.</b> Four new ones every morning, a free chest when you finish them all.</td>
<td width="50%"><img src="docs/media/shop.png" alt="The shop"><br>
<b>Shop.</b> Free spins, lucky charm, roulette insurance, AI earnings ×2. Prices follow your wealth.</td>
</tr>
</table>

- **Chests** open on a spinning reel, odds displayed. One free House chest a day.
- **25 boosts and 25 curses.** Boosts soften a loss or raise a win.
  Online, curses go to your colleagues: a black cat on their slots, a rain cloud on their screen, a pickpocket in their wallet.

## 🏆 Play with your team

<table>
<tr>
<td width="50%"><img src="docs/media/leaderboard.png" alt="Live leaderboard with rank titles and big wins"><br>
<b>Live leaderboard.</b> Balances, rank titles and the latest big wins, updated live.</td>
<td width="50%"><img src="docs/media/bigdraw.png" alt="The weekly Big draw pot"><br>
<b>Big draw.</b> Everyone feeds a shared pot. Every Friday at 16:00 (Paris time), one player takes it all.</td>
</tr>
</table>

Host one casino for your colleagues on **Cloudflare's free tier**:

1. You deploy it and open your organizer link.
2. In *House, Account*, one button creates an **invite link** per colleague.
3. They pick a nickname and a password, click *Plug in my AI*, paste one command. Done.

**Private by design.** Hooks only send *"answer finished"* or *"tool used"*,
never your prompts, code or file names. Invite-only, hashed passwords, one
server-side wallet per player, strict security headers. Details in [SECURITY.md](SECURITY.md).

<img align="right" src="docs/media/mobile.gif" width="240" alt="The slot machine spinning on a phone, 3D mockup">

## 📱 In your pocket

Same casino on a phone, in the browser: no app to install.

Perfect for the five minutes while your AI runs the test suite.

<br clear="right">

## 🕹 Insert coin

**Just looking?** [Play the demo in your browser](https://whitemuush.github.io/prompt-and-gambling/): nothing to install, chips saved in your browser,
and a simulated AI earns them at the online pace. Plug in your own AI with one of the options below.

**Solo, on your machine** (Python 3, zero dependencies):

```bash
git clone https://github.com/WhiteMuush/prompt-and-gambling.git
cd prompt-and-gambling && python3 server.py
# then open http://127.0.0.1:7777
```

**Solo, always on** (Podman + systemd, Claude Code hooks included):

```bash
./install.sh
```

**With your team**:

```bash
cd online && npm ci
npx wrangler login && npx wrangler secret put ADMIN_TOKEN && npx wrangler deploy
node scripts/admin.mjs invite-admin "You"
```

Everything else is in the [full guide](docs/GUIDE.md).

## 🤝 Contributing

New game, new AI tool, new theme? PRs welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).
Found a security issue? Report it privately, see [SECURITY.md](SECURITY.md).

---

<p align="center">
  <a href="LICENSE">MIT</a> &nbsp;|&nbsp; made by <a href="https://linktr.ee/melvinpetit">Melvin PETIT</a><br>
  <sub>Not a gambling service. If real-money gambling is a problem for you, <a href="https://www.gamblingtherapy.org">help exists</a>.</sub>
</p>
