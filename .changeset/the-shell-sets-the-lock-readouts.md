---
"@domicile-desktop/engine": minor
"@domicile-desktop/sdk": minor
"@domicile-desktop/system-audio": minor
"@domicile-desktop/system-backlight": minor
"@domicile-desktop/system-battery": minor
"@domicile-desktop/system-bluetooth": minor
"@domicile-desktop/manganese": patch
"@domicile-desktop/test-harness-e2e": patch
"@domicile-desktop/test-support": patch
"domicile": minor
---

The shell sets the calls a locked desktop runs for its lock screen:
`domicile.session.setLockReadouts`, with entries built by `LockReadout` and
`ReadoutWord` from `@domicile-desktop/sdk/system`. Each `system-*` library exports the list
its lock screen calls need as `lockScreenReadouts` from `./lock-screen`, and
manganese sends the lists of the four its lock bar uses. Before a shell sends
a list, a locked desktop runs no readout.
