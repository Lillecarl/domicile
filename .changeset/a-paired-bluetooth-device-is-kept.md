---
"@domicile-desktop/manganese-bar-module-bluetooth": patch
"@domicile-desktop/system-bluetooth": patch
"domicile": patch
---

`pair` makes the adapter pairable until it is done, so BlueZ keeps the pairing once the device disconnects. It takes the desktop's `session` too, to end that at the unlock when the desktop locked meanwhile. `onceUnlocked` asks again at each unlock for what the lock refuses.
