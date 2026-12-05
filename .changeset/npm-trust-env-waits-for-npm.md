---
"@domicile-desktop/npm-claim": patch
---

`npm-trust-env` asks the registry, not npm's cache, and waits up to 30 s for a
new trusted publisher to show before giving up.
