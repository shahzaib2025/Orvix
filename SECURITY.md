# Security policy

## Secrets never live in this repository

API keys, tokens, passwords and mail credentials belong in the local `.env`
file only. `.env` is ignored by Git and must never be committed, pasted into an
issue, or attached to a screenshot.

- Template: `.env.example` (names only, no values)
- Local file: `.env` (ignored)
- Before every push: `npm run check:secrets`
- A pre-commit hook runs the same check when enabled with
  `git config core.hooksPath .githooks`

## Rules for contributors

1. Never commit `.env`, `*.pem`, `*.key`, `*.pfx`, `*.p12`, or `client_secret*.json`.
2. Never commit captured app data. Benchmark `userData` folders and
   `whatsapp-server/data/` can contain keys, sessions, contacts and chat history.
3. Never print a key in a log, test failure message, or issue report. Log only
   the provider name and an error category.
4. Use the key pool instead of hardcoding a key in source.

## If a key is exposed

Deleting the file is not enough. Git history keeps it, and public forks may
already have it.

1. Revoke the key at the provider immediately and issue a new one.
2. Remove the value from your local `.env` changes and rotate every key in the
   same pool.
3. If it was pushed, treat it as compromised. Rewriting history does not recall
   copies, so rotation is the only real fix.
4. Check provider dashboards for unexpected usage after the leak window.

## Reporting a vulnerability

Report privately to the repository owner. Do not open a public issue that
includes a working key, exploit, or personal data.
