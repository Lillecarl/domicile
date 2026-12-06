---
"domicile": patch
---

Every process the compositor starts leads its own session with no controlling terminal, so one prompting on the desktop's tty, as `git` does for a password, can no longer stop the compositor.
