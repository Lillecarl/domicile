---
"domicile": patch
---

An app closing a screen cast session as the desktop ends it no longer deadlocks the portal backend. Both took the session's and the object server's locks in opposite orders, and the next share never started.
