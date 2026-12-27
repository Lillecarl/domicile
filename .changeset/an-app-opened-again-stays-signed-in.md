---
"domicile": patch
---

Opening an Electron app that is already running no longer signs it out. The
second process hands over and quits, and took the session cookies with it.
