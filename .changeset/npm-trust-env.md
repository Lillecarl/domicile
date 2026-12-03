---
"@domicile-desktop/npm-claim": patch
---

`npm-trust-env` makes `publish-packages.yml` in the `publish` environment each
published package's only npm trusted publisher, and `NPM_OTP_COMMAND` lets
the npm tools get one-time codes from a command instead of asking.
