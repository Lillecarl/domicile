---
"domicile": minor
"@domicile-desktop/app-host-electron": minor
"@domicile-desktop/test-security": patch
"@domicile-desktop/sandbox": patch
---

Electron apps' main processes run on Node instead of Bun: Domicile ships Node 26 beside Bun (the builder stays on Bun). Apps get Node's own `module.registerHooks`, so an app's first start no longer reads every script it ships, and VSCodium's window opens about 0.25 s sooner. `net.fetch` reads `file:` URLs as Electron's does.

`@domicile-desktop/sandbox/sandboxed-env`'s `nodeExecutable()` finds Node on PATH past the `node` that `bun run` puts first, which is Bun.
