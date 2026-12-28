---
"@domicile-desktop/engine": patch
"domicile": patch
---

Closing a browser window again while its page's `beforeunload` question is up keeps the window until the question is answered. Half a second after the first close, a second one closed the window and lost what was in it.
