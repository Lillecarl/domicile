---
"@domicile-desktop/sandbox": patch
---

The runtime sandbox checks the files a package's `fs` opens the same way under Node as under Bun, whichever file calls it.
