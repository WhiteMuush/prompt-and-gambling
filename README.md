![Prompt & Gambling](docs/media/banner.png)

# Prompt & Gambling

[![CI](https://github.com/WhiteMuush/prompt-and-gambling/actions/workflows/ci.yml/badge.svg)](https://github.com/WhiteMuush/prompt-and-gambling/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Works with Claude Code](https://img.shields.io/badge/Claude%20Code-supported-d97757.svg)](#plug-in-your-ai)
[![Works with OpenCode](https://img.shields.io/badge/OpenCode-supported-111.svg)](#plug-in-your-ai)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

**English** | [Français](README.fr.md)

Every answer your AI coding assistant finishes, every tool it runs, drops
**fictional tokens** in your wallet. Spend them in a clean, fast casino:
slot machine, European roulette, blackjack, video poker, Mines and Crash.
Play alone on your machine, or race your colleagues on a live leaderboard.

> **No real money, ever.** Tokens can't be bought, sold or cashed out. It's a
> toy that turns long coding sessions into a game, nothing more.

<p align="center">
  <img src="docs/media/slots.gif" width="49%" alt="Slot machine">
  <img src="docs/media/roulette.gif" width="49%" alt="European roulette">
</p>

## Quick start

**Solo, on your machine** (Python 3, no dependency):

```bash
git clone https://github.com/WhiteMuush/prompt-and-gambling.git
cd prompt-and-gambling
python3 server.py          # then open http://127.0.0.1:7777
```

**Solo, in a container** that starts with your session (Podman + systemd):

```bash
./install.sh               # builds the image, adds a Quadlet service and the hooks
./install.sh --uninstall   # removes everything except your wallet
```

**With colleagues**, on Cloudflare's free tier: see [Online version](#online-version).

## Six games, all fair, all server-side

| Game | Rules | Return to player |
|---|---|---|
| **Slot machine** | 3 reels, progressive jackpot on ✻✻✻, auto mode | ≈ 95.7 % |
| **Roulette** | European single zero, straight up, even chances, dozens, columns | 97.3 % |
| **Blackjack** | 6 decks, dealer stands on 17, 3:2 blackjack, double, split, insurance | ≈ 99 % |
| **Video poker** | Jacks or Better 9/6, hold with a click or keys 1 to 5 | ≈ 99.5 % |
| **Mines** | 5×5 grid, 1 to 24 mines, cash out whenever you want | 97 % |
| **Crash** | the multiplier climbs until a crash point drawn in advance, auto cash-out | 97 % |

Every draw uses a cryptographic RNG **on the server**. The browser only animates
a result it already received, so there is nothing to tweak in the page.

<p align="center">
  <img src="docs/media/crash.gif" width="49%" alt="Crash">
  <img src="docs/media/blackjack.gif" width="49%" alt="Blackjack">
</p>

## The House

Something to spend tokens on, and something to chase:

- **Ranks** from Visitor to Legend, earned by how much you wager. Each rank
  boosts your AI earnings (up to +50 %) and gives a black chest.
- **Chests** with displayed odds per rarity, opened on a spinning reel.
  One free chest a day.
- **Daily missions**, four new ones every morning.
- **Boosts**: free spins, lucky charm, roulette insurance, AI earnings ×2.
- **Themes and card backs**, some only found in chests.

<p align="center">
  <img src="docs/media/chest.gif" width="62%" alt="Opening a chest">
  <img src="docs/media/mobile.gif" width="22%" alt="Video poker on a phone">
</p>

## Plug in your AI

| Tool | How | What earns tokens |
|---|---|---|
| **Claude Code** | `Stop` and `PostToolUse` hooks | +25 per finished answer, +5 per tool |
| **OpenCode** | plugin (`session.idle`, `tool.execute.after`) | same |

Plus a daily bonus from 200 to 1,000 depending on your rank. In Claude Code the
status line shows your balance.

**Privacy:** hooks only send the event type (*answer finished* or *tool used*).
Never your prompts, code, file names or project names.

## Online version

The `online/` folder runs the same casino on **Cloudflare Workers** with a live
leaderboard for a team. It fits in the free tier.

![Live leaderboard](docs/media/leaderboard.png)

What keeps it safe:

- **Invite-only**: each link works once and expires after 7 days. The code
  travels after the `#`, so it never reaches a server log.
- **Sessions** in a `__Host-` cookie (`HttpOnly`, `Secure`, `SameSite=Strict`).
- **No secret stored in clear**: invitations, sessions and tokens are kept as SHA-256 hashes.
- **One Durable Object per player** processes actions one at a time: two tabs
  can't spend the same tokens twice. Every token movement is written to a ledger.
- **Strict CSP**, origin checks on every action, rate limits, no third-party
  resource (fonts are self-hosted).
- **Players only see** each other's nickname, balance, rank and big wins.
  Anyone can delete their account and all their data.

Deploy and invite:

```bash
cd online && npm ci
npx wrangler login
npx wrangler secret put ADMIN_TOKEN
npx wrangler deploy
node scripts/admin.mjs invite "Ada"      # one-time invitation link
```

Colleagues open the link, pick a nickname, then follow *House, Account* to plug
in Claude Code or OpenCode with one command.

## Project layout

```
prompt-and-gambling/
├── server.py, wallet.py   # local casino: Python standard library only
├── earn.py, statusline.py # Claude Code hook and status line (local)
├── install.sh, Containerfile
├── static/                # the page: HTML, CSS, JS, self-hosted fonts
├── online/
│   ├── src/               # Worker, game engine, Durable Objects
│   ├── hook/              # hook.py for Claude Code, plugin for OpenCode
│   ├── scripts/admin.mjs  # invitations, players, revocation
│   └── test/              # engine tests and end-to-end security tests
├── tests/                 # local engine tests
└── docs/                  # architecture, media
```

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tests

```bash
python3 -m unittest discover tests        # 67 tests, local engine
cd online && npm test                     # 52 tests, online engine
node test/e2e.mjs                         # 17 end-to-end checks against wrangler dev
```

## Good to know

- The interface is in **French** for now. An English UI is welcome as a contribution.
- The display font is [Anton](https://fonts.google.com/specimen/Anton) (OFL). If you
  own another font for personal use, drop it in `static/fonts/` as
  `Thunder-ExtraBoldLC.otf`: it's picked up locally and never committed nor deployed.

## Contributing

PRs welcome, see [CONTRIBUTING.md](CONTRIBUTING.md). New games, new AI tools,
translations, all good.

## Security

Found a vulnerability? Follow [SECURITY.md](SECURITY.md) and report it privately,
**do not** open a public issue.

## License

[MIT](LICENSE). Use, modify and share freely, but credit the original author
(Melvin PETIT / WhiteMuush). Fonts are under the SIL Open Font License.

## Disclaimer

Prompt & Gambling is a game with **fictional tokens and no monetary value**.
It is not a gambling service and must not be turned into one. If gambling with
real money is a problem for you or someone close, help exists:
[gamblingtherapy.org](https://www.gamblingtherapy.org).

## Linktree

<https://linktr.ee/melvinpetit>

### Thank you!
