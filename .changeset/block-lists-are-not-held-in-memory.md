---
"@domicile-desktop/engine": patch
"domicile": patch
---

Ad blocking no longer holds its filter lists' text in memory once the blocker is built: about 5 MiB less in the engine's browser process with EasyList and uBlock Origin's lists.
