---
"@domicile-desktop/engine": minor
"@domicile-desktop/sdk": minor
"domicile": minor
---

`displays.asleep()` streams whether every monitor sleeps after `displays.sleep()` or `domicile sleep-displays`, at once and on each change. A shell hears `false` when input, `displays.wake()` or `domicile wake-displays` lights them, so a lock it set to follow the dark screen can be canceled. Allowed while the desktop is locked.
