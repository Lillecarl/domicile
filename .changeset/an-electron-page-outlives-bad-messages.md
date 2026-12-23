---
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron app keeps running when a message holds half an emoji or its preload's `loaded` listener throws, its preload runs on plain `http:` pages, and what its `protocol.handle` streams reaches the page intact.
