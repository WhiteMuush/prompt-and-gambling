# Prompt & Gambling, full guide


A casino in your browser, fed with tokens by your coding sessions with an AI (Claude Code or OpenCode). Tokens are fake: no real money ever goes in or out.

Address: http://127.0.0.1:7777 (a tab opens directly with `#roulette`, `#mines`, `#maison`…)

## Install with Podman

```sh
git clone https://github.com/WhiteMuush/prompt-and-gambling.git
cd prompt-and-gambling
./install.sh
```

The script:

1. builds the image (Python 3.13 slim, no external dependency);
2. creates a Quadlet user service that starts the container with each session, on `127.0.0.1:7777` only;
3. keeps the wallet in `~/.local/share/prompt-and-gambling`, which stays yours on the host;
4. adds the hooks and the status line to `~/.claude/settings.json` without touching the rest.

The container runs without privileges: read-only filesystem, no capabilities, 128 MB of memory.

Options: `CASINO_PORT=8080 ./install.sh` for another port, `./install.sh --uninstall` to remove everything (the wallet is kept). To update: `git pull && ./install.sh`.

Requirements: Podman, systemd and Python 3 on the host (the Claude Code hooks run outside the container).

## Games

| Game | Rules | Return to player |
|---|---|---|
| Slots | 3 reels, progressive jackpot on ✻✻✻ (2% of every paid bet), Auto mode | about 95.7% without the jackpot |
| Roulette | European, single zero, straight numbers, even chances, dozens | 97.3% |
| Blackjack | 6 decks, dealer stands on 17, blackjack pays 3 to 2, double, split a pair, insurance on an Ace | about 99% |
| Video poker | Jacks or Better 9/6: hold cards (click or keys 1 to 5), draw once | about 99.5% with optimal strategy |
| Mines | 5×5 grid, 1 to 24 mines, cash out whenever you want | 97% |
| Crash | the multiplier climbs to a point drawn in advance, auto cash out available | 97% |

Every draw happens on the server, never in the browser.

There is no maximum bet. The opening bet of a round (a spin, a deal, the total on the roulette table) must be at least 1% of your balance, rounded down, and never less than 1. Insurance, double and split follow the bet already placed and are not checked against it. A curse that caps bets lowers the minimum to that cap.

## Earning tokens with your AI

The `Stop` and `PostToolUse` hooks in `~/.claude/settings.json` run `earn.py`:

- +25 per finished reply, +5 per tool used;
- daily bonus from 150 to 3,120 depending on your rank;
- rank bonus on these earnings (up to +74%), doubled with the Claude ×2 boost.

Online the pace is strict, and enforced by the server: +25 for a reply (at most once a minute), +2 for a tool (at most once every 30 seconds), 1,500 points a day at most. The hook only reports the event type; the server alone decides what it is worth. Online ranks follow AI points earned (3,000 up to 540,000 points, about a year at the daily cap), so replaying games cannot farm them. The Claude Code status line shows your balance (`statusline.py`).

## The House

- Ranks: 100 of them in 10 tiers (Dirt, Bronze, Silver, Gold, Platinum, Ruby, Sapphire, Emerald, Diamond, Mythic), from Looser to The House Itself. Locally they follow the total amount bet (1,000 up to 500,000,000), online the points earned with your AI (3,000 up to 540,000). The list lives in `shared/ranks.json`. Each rank reached for the first time gives a House chest, and the first rank of each tier a Black chest too; a rank never pays twice. The higher the tier, the louder the rank name and its rank-up show.
- Shop: free spins (10 or 50), lucky charm, roulette insurance, Claude ×2.
- 25 boosts and 25 curses driven by one shared engine (shared/items.json): boosts raise a win or soften a loss; curses shave another player's win, lock a game, burn or steal tokens, or dress up their screen. Anything touching another player's AI points costs a million and needs a ticked "I alone am responsible" box.
- The shop scales to your own wealth, a snapshot taken once a day: a casual balance pays the base price, a rich one pays up to double, a broke one gets a discount.
- Curses, online only, cast on another player from the leaderboard: Black cat (next 5 slots wins halved), Rain cloud (rain on their screen for an hour), Freeze (no AI earnings for an hour), Pickpocket (steal 10%, up to 5,000). Always pricier than what they can take, and nothing blocks them.
- Chests: one free House chest every day, odds shown by rarity.
- Daily missions: 4 drawn every morning, a free chest when all are claimed.
- Themes come with ranks, never from the shop: Midnight at rank 5, then one per tier (Copper, Felt, Velvet, Platinum, Ruby, Sapphire, Emerald, Diamond, Mythic) and The House at rank 99. The last ones have living backgrounds. Gold stays a chest exclusive. Card backs are still sold and only change colors.

## Keyboard

Space spins or deals. At blackjack: H hit, S stand, D double, P split. Escape closes a chest.

## Files

| File | Role |
|---|---|
| `server.py` | HTTP server (Python standard library), game rules, shop |
| `wallet.py` | shared wallet under lock, ranks, missions |
| `earn.py` | Claude Code hook |
| `statusline.py` | Claude Code status line |
| `static/` | page, styles, display logic, synthesized sound |
| `data/wallet.json` | the wallet; a damaged file is kept as `wallet.corrupt-*.json` |
| `demo/` | the playable demo on GitHub Pages: the online engine answers the page in the browser |

## Commands

```sh
systemctl --user restart prompt-and-gambling     # restart
journalctl --user -u prompt-and-gambling -f      # follow the logs
python3 -m unittest discover tests               # run the tests (throwaway wallet)
```

To test without touching your real balance:

```sh
CASINO_DATA=/tmp/casino-test CASINO_PORT=7778 python3 server.py
```

## Playable demo

The demo on GitHub Pages runs the online engine (`online/src/casino.js`) inside the browser: `demo/api.js` answers the page's `/api` calls, the wallet stays in the visitor's `localStorage`, and a simulated AI earns chips at the online pace (one reply a minute, one tool every 30 seconds). There is no leaderboard, Big draw or curse on other players, since those need a server.

```sh
node demo/build.mjs              # builds the site in _site/ (needs npm ci in online/ first)
node --test demo/test/           # demo tests, also run by npm test in online/
```

The `Demo on GitHub Pages` workflow builds and publishes it on every push to `main` that touches the page, the engine or the demo.

## Online version, with your colleagues

The `online/` folder holds the same casino hosted on Cloudflare Workers, with a shared live leaderboard. The page is the same as the local version; it detects by itself that it runs online.

### What protects the casino

- **Invite only**: each link works once and expires after 7 days. The code travels after the `#` of the address, so it never shows up in any server log.
- **Accounts**: nickname and password (8 characters minimum), chosen at sign-up. The password is hashed (PBKDF2); 5 failures in a row lock the account for 15 minutes.
- **Session**: a protected `__Host-` cookie (`HttpOnly`, `Secure`, `SameSite=Strict`), valid 30 days.
- **No secret stored in clear**: invites, sessions and tokens are only kept as SHA-256 hashes.
- **Randomness and balances on the server only**: one Durable Object per player handles its actions one at a time, so two tabs can never spend the same bet twice. Every token movement is written to a log.
- **Web protections**: origin check on every action, strict content security policy, no external resource (fonts hosted on the site), per-player rate limit.
- **AI earnings**: each event has a unique id (duplicates are ignored), the server paces events (one reply a minute, one tool every 30 seconds) and caps AI points at 1,500 a day, so a fast agent or a script earns no more than a steady session.

### Weekly pot

In the Big draw tab, everyone can put points in a shared pot until Friday 15:00 Paris time (deposits are final), as often as they like (10 to 5,000 per deposit). Every Friday at 16:00, Paris time, the server draws one winner who takes the whole pot. Chances are proportional to what each player put in, and the house takes nothing. `node scripts/admin.mjs draw` runs the draw right away.

### What is shared

- The hook only sends the event type: reply finished or tool used. Never your messages, code, files or project names.
- Other players see your nickname, balance, rank and big wins (5,000 net tokens or more). Nothing else.
- Every player can change their nickname or delete their account from House, Account (deleting erases everything).
- The organizer can create a personal link (one sign-up) or a team link (20 sign-ups) from House, Account.

### Plugging in your AI

Claude Code and OpenCode are supported. In House, Account, the "Plug in my AI" button gives a command to paste into a terminal (valid 15 minutes, single use). Nothing else to copy. The `hook.py` script connects the Claude Code hooks and installs the OpenCode plugin (`~/.config/opencode/plugins/prompt-points.js`). `python3 ~/.config/prompt-points/hook.py remove` disconnects everything.

### Deploy and administer

```sh
cd online
npm install
npx wrangler login                      # once
npx wrangler secret put ADMIN_TOKEN     # admin secret, also keep it in ~/.config/prompt-and-gambling/admin.json
npx wrangler deploy
```

`SITE_URL` in `wrangler.jsonc` is the one public address: invite links and hook installs always use it, and pages opened on any other host (`www.`, `workers.dev`) redirect there. API calls still answer on every host, so hooks installed with an older address keep earning.

`~/.config/prompt-and-gambling/admin.json` holds `{"url": "https://promptandgambling.site", "token": "..."}` (mode 600). Then:

```sh
node scripts/admin.mjs invite-admin "You"  # your invite: you can then invite from House, Account
node scripts/admin.mjs invite "Name"       # single-use invite link
node scripts/admin.mjs invite-group 20     # one link for the whole team, 20 sign-ups
node scripts/admin.mjs players             # players and whether their AI is connected
node scripts/admin.mjs password <id>       # forgotten password: gives a temporary one
node scripts/admin.mjs revoke <id>         # cuts all access for a player
node scripts/admin.mjs reset               # new season: every account back to 0 tokens and 5 free spins
```

Online, every player starts with 0 tokens and 5 free spins: the rest comes from their AI.

### Tests

```sh
npm test                                 # game engine (53 tests)
npx wrangler dev --port 8788 &           # local server, with ADMIN_TOKEN in .dev.vars
node test/e2e.mjs                        # 22 end-to-end checks, security included
```
