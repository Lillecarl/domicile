---
"@domicile-desktop/engine": patch
"domicile": patch
---

A compositor restarted right after a crash waits for the engine to listen on its broker socket again, instead of sometimes failing to start because it dialed first.
