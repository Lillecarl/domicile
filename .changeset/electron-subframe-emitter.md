---
"@domicile-desktop/app-host-electron": patch
---

Make `SubFrame` extend `EventEmitter` like `WebFrameMain`, so `frame-created` listeners can call `frame.once(...)` / `frame.on(...)` without throwing (fixes Vencord/Vesktop).
