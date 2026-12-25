---
"domicile": patch
---

Quitting an Electron app ends its in-memory sessions and its session cookies, as
in Electron. They stayed until the desktop's browser ended, so the app's next
start was still signed in.
