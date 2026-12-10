![Prompt & Gambling](docs/media/banner.png)

<p align="center">
  <b>Your AI writes the code. You hit the tables.</b><br>
  <a href="docs/GUIDE.md">Full guide</a> &nbsp;|&nbsp; <a href="#-insert-coin">Play now</a>
</p>

---

You ask Claude Code or OpenCode for a refactor. It thinks, runs a few tools, answers.
Meanwhile, **chips drop into your wallet**. By the end of the day you have a stack,
and six tables waiting for you.

Then Friday comes, and the leaderboard tells everyone who prompted the hardest.

> 🎲 **Play money only.** No real money goes in or out: nothing to buy, nothing to cash out, no prizes.
> It's a leaderboard game between colleagues, not gambling.

## 🪙 How you earn

| Your AI... | You get |
|---|---|
| finishes an answer | **+25** chips |
| uses a tool (edit, search, run...) | **+5** chips |
| is used for the first time today | daily bonus, **200 to 1,000** |

Higher ranks boost every gain, up to **+50 %**. A daily cap keeps things fair:
a script spamming fake events never beats an honest heavy user.

Your balance sits in your Claude Code status line: `⚡ 12,450 IA-Silver-Gambler II`

## 🎰 The tables

<table>
<tr>
<td width="50%"><img src="docs/media/slots.gif" alt="Slot machine"><br>
<b>Slot machine.</b> Three reels, a progressive jackpot fed by every spin, and an auto mode for the lazy.</td>
<td width="50%"><img src="docs/media/roulette.gif" alt="Roulette"><br>
<b>Roulette.</b> European, single zero. Stack chips on numbers, colors, dozens, then watch the ball.</td>
</tr>
<tr>
<td><img src="docs/media/blackjack.gif" alt="Blackjack"><br>
<b>Blackjack.</b> Six decks, split, double, insurance. Blackjack pays 3 to 2.</td>
<td><img src="docs/media/crash.gif" alt="Crash"><br>
<b>Crash.</b> The multiplier climbs... and climbs... cash out before it crashes. Or don't.</td>
</tr>
</table>

Plus **Video poker** (Jacks or Better, up to ×800 for a royal flush) and **Mines**
(25 tiles, you choose the danger, every safe tile raises the payout).

Every table has a **Rules** button: three plain lines, no casino jargon.
Every draw happens on the server with a cryptographic RNG, so there is nothing to tweak in the page.

## 🏠 The House

Chips are meant to be spent.

<p align="center">
  <img src="docs/media/chest.gif" width="64%" alt="Opening a chest">
  <img src="docs/media/mobile.gif" width="23%" alt="Playing on a phone">
</p>

- **Ranks** from Looser to IA-Diamond-Gambler III, earned by how much you play.
- **Chests** opened on a spinning reel, odds displayed. One free chest a day.
- **Daily missions**, four new ones every morning.
- **Boosts**: free spins, lucky charm, roulette insurance, AI earnings ×2.
- **Themes and card backs**, some only found in chests.

Works just as well on a phone: no scrolling, no app.

## 🏆 Play with your team

![Live leaderboard](docs/media/leaderboard.png)

Host one casino for your colleagues on **Cloudflare's free tier**:

1. You deploy it and open your organizer link.
2. In *Maison, Compte* (House, Account), one button creates an **invite link** per colleague.
3. They pick a nickname and a password, click *Brancher mon IA* (plug in my AI), paste one command. Done.

The leaderboard updates live, and big wins show up in the feed for everyone to see.

**Private by design.** Hooks only send *"answer finished"* or *"tool used"*,
never your prompts, code or file names. Invite-only, hashed passwords, one
server-side wallet per player, strict security headers. Details in [SECURITY.md](SECURITY.md).

## 🕹 Insert coin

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

Everything else is in the [full guide](docs/GUIDE.md). The guide and the UI are in French for now.

## 🤝 Contributing

New game, new AI tool, English UI? PRs welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).
Found a security issue? Report it privately, see [SECURITY.md](SECURITY.md).

---

<p align="center">
  <a href="LICENSE">MIT</a> &nbsp;|&nbsp; made by <a href="https://linktr.ee/melvinpetit">Melvin PETIT</a><br>
  <sub>Not a gambling service. If real-money gambling is a problem for you, <a href="https://www.gamblingtherapy.org">help exists</a>.</sub>
</p>
