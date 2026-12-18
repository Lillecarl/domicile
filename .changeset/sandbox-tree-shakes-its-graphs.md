---
"@domicile-desktop/sandbox": patch
---

The sandbox's graphs leave out the modules of side-effect-free packages that nothing reads, such as zod's locales.
