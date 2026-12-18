---
"@domicile-desktop/sandbox": patch
---

The runtime sandbox's proxies share one set of traps instead of making about 21 frozen functions each: an Electron app's main process takes several MiB less memory.
