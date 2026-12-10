## What changes

## How it was tested

- [ ] `python -m unittest discover tests`
- [ ] `cd online && npm test`
- [ ] `node test/e2e.mjs` against `wrangler dev` (if the online version changed)
- [ ] Screens checked on desktop and on a phone width, no page scroll

## Checklist

- [ ] Every draw stays on the server, never in the browser
- [ ] Nothing new leaves the player's machine (hooks only send the event type)
- [ ] No secret, token or personal data in the diff
