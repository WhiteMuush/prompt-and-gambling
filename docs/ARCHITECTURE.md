# Architecture

Prompt & Gambling has two backends for one page.

```
                ┌─────────────── static/ (same page for both) ───────────────┐
                │ gate.js → /api/me ? online : local      app.js, app.css    │
                └───────────────┬───────────────────────────────┬────────────┘
                                │                               │
          local: server.py (Python stdlib)          online: Cloudflare Worker
          wallet.json under a file lock               ├── Registry  (invites, sessions, hook tokens)
          earn.py ← Claude Code hooks                 ├── Player    (one per player: wallet + ledger)
                                                      └── Lobby     (leaderboard + WebSocket fan-out)
                                                            ▲
                                    hook.py (Claude Code) ──┤ POST /api/earn  {event, id}
                                    plugin  (OpenCode)   ───┘
```

## The page

`gate.js` asks `/api/me`. The local Python server has no such route, so the page
loads the casino straight away. Online, the route answers in JSON: without a
session the gate shows the invitation form, with one it loads `app.js`.

## Game engines

`server.py` and `online/src/casino.js` hold the same rules: same payouts, same
odds, same messages. Both work on a plain wallet object, so a rule change is
one function on each side, plus a test on each side.

All randomness is cryptographic (`secrets.SystemRandom` in Python,
`crypto.getRandomValues` with rejection sampling in JavaScript).

## Online: why three kinds of Durable Objects

- **Registry**, a single instance. It only stores SHA-256 hashes of invitation
  codes, session cookies, setup codes and hook tokens, and PBKDF2 hashes of passwords. Consuming an invitation and creating
  the player happen in one transaction, so a link can't be used twice.
- **Player**, one instance per player. A Durable Object runs one request at a
  time and the wallet is read, changed and written with no `await` in between:
  parallel requests from several tabs can't spend the same tokens twice. Every
  balance change is appended to a ledger (last 5,000 rows).
- **Lobby**, a single instance. Players push their public line (nickname,
  balance, rank, biggest win) and big wins; the Lobby broadcasts the board to
  connected browsers with hibernating WebSockets. Each player has at most one
  push in flight, so bursts of AI events never pile up connections.

## Request checks (online)

1. Every response gets a strict CSP, `nosniff`, `no-referrer`, HSTS, COOP/CORP.
2. `POST` requests must come from the site's own origin (CSRF), carry JSON,
   and stay under 16 KiB.
3. A session cookie is required for everything except joining and `/api/earn`,
   which takes a hook token in `Authorization: Bearer`.
4. Players are rate limited (60 actions per 10 s) and AI events are
   de-duplicated by id and capped at 400 paid events per hour.

## Free plan budget (online)

Everything runs on the Cloudflare Workers free plan. Daily quotas: 100k Worker
requests, 100k Durable Object requests (each RPC call counts), 5M SQLite rows
read, 100k rows written.

- `npm run test:rows` (in CI) fails when a route reads or writes more rows than its budget.
- Durable Objects keep hot data in memory: the Lobby board, the hourly AI event count.
- Nothing is written when nothing changed (a Crash poll, an unpaid AI event).
- The hooks skip events inside the reward gaps; the page polls every 5 s, never while hidden.

## Design rules

- One screen, no page scroll, from a 390 px phone to a 1920 px screen.
- Text 13 px minimum, four sizes, sentence case (uppercase only in the navigation).
- Touch targets of 44 px, visible focus, keyboard shortcuts (Space, T, R, D, S, Esc).
- Themes only change colors. Accent text uses `#b8161d` for contrast; the brighter
  `#e63030` is decorative only.
- Confetti only for big wins. No fake urgency, no hidden odds: chest odds are shown.
