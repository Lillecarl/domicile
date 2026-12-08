---
"domicile": patch
---

An Electron app run on the engine gets `USER` and `SHELL` from the user's passwd entry when the session leaves them unset, as a login gives them, so VSCodium finds the login shell and its environment.
