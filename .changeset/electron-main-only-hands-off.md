---
"@domicile-desktop/app-host-electron": patch
---

The Electron host's start moves from `main.ts` to `run-app.ts`, so `main.ts` only makes the hand-offs of host power and the security gate holds only that.
