---
"@domicile-desktop/npm-claim": patch
---

`npm-trust-env` makes `publish-packages.yml` in the `publish` environment each
published package's only npm trusted publisher. Every npm tool asks for a
one-time code once, uses it until npm turns it down, then asks for the next.
