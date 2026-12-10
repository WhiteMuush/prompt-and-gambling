# Contributing

Thanks for wanting to help. The project is small on purpose: plain Python for
the local casino, plain JavaScript for the online one, no framework, no build step.

## Ground rules

1. **Every draw happens on the server.** The browser only animates a result it
   already received.
2. **Hooks send the event type and nothing else.** No prompts, code, file names
   or project names ever leave the player's machine.
3. **One screen, no page scroll**, on a 1366×768 laptop and on a 390 px phone.
4. **The two engines stay in sync.** A rule change in `server.py` needs the same
   change in `online/src/casino.js`, with a test on both sides.
5. **Design rules**: text at 13 px minimum, sentence case, 44 px touch targets,
   themes only change colors. See `docs/ARCHITECTURE.md`.

## Running the tests

```sh
python -m unittest discover tests        # local engine
cd online && npm ci && npm test           # online engine
npx wrangler dev --port 8788 &            # local Worker (needs ADMIN_TOKEN in online/.dev.vars)
node test/e2e.mjs                         # end-to-end, security included
```

## Adding a game

1. Write the rules in `server.py` as `play_<game>(w, body)` and register it in `GAMES`.
2. Port it to `online/src/casino.js` and register it in `GAMES` there too.
3. Add tests in `tests/test_server.py` and `online/test/casino.test.js`,
   including bad inputs (negative bets, booleans, wrong types).
4. Add the section in `static/index.html`, the logic in `static/app.js`, the
   styles in `static/app.css`, and a tab in the navigation.

## Adding another AI tool

Look at `online/hook/opencode-casino.js`: a plugin only has to POST
`{"event": "reply" | "tool", "id": "<uuid>"}` to `/api/earn` with the player's
token. Then teach `online/hook/casino_hook.py setup` to install it.

## Commits and pull requests

Small, focused pull requests. Fill in the template, and never paste a token.
