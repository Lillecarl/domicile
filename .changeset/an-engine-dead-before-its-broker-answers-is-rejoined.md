---
"@domicile-desktop/engine": patch
"@domicile-desktop/compositor": patch
"domicile": patch
---

A desktop whose browser died before its broker answered stays black no more. Such a browser never said `disconnected`, and the compositor knew an engine's pid only from its first page, so the restarted engine's page read as the dead one's and was never joined. The engine library now names the browser it dialed (`domicile_engine_browser_pid`, from `SO_PEERCRED` on the broker socket), and the compositor compares against it from the start.
