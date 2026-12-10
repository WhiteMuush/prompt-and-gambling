# Security Policy

## Scope

Prompt & Gambling handles **fictional tokens only**, but the online version
runs on the internet and stores invitations, sessions and hook tokens. In scope:

- Bypassing the invitation, session or admin authentication
- Reading or changing another player's wallet, or forging leaderboard entries
- Spending the same tokens twice, or influencing a draw (all draws are server-side)
- Cross-site attacks (XSS, CSRF, clickjacking) against the web page
- The hook script or OpenCode plugin leaking anything beyond the event type
- The install script or container doing something unsafe on the host

Out of scope: earning tokens faster by sending fake hook events with **your own**
token. It cannot be fully prevented (the hook runs on the player's machine); it
is limited by de-duplication and an hourly cap.

## Reporting a vulnerability

Please **do not** open a public issue. Use GitHub's private advisories:
<https://github.com/WhiteMuush/prompt-and-gambling/security/advisories/new>

Include what you found, how to reproduce it, the affected commit, and any
suggested fix. You will get an acknowledgement within **5 business days**, and
a fix or remediation plan within **30 days** of acknowledgement.

## For people hosting their own instance

- Generate `ADMIN_TOKEN` with at least 32 random bytes and store it only as a
  Worker secret and in `~/.config/prompt-and-gambling/admin.json` (mode 600).
- Never share a hook token: anyone holding it can earn tokens for that player.
  Generating a new one in Maison, Compte revokes the old one.
- Invitation links work once and expire after 7 days. Revoke a player with
  `node scripts/admin.mjs revoke <id>`.
