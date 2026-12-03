---
"@domicile-desktop/auth": patch
"@domicile-desktop/npm-claim": patch
---

`npm-claim`, `npm-claim-cleanup` and `npm-trust-env` log in and ask for npm one-time codes through the new shared `tools/auth`, and log in to npm again when its login ends partway through.
