---
"domicile": patch
---

Apps get their own scopes again when Domicile starts from a tty login: the launcher no longer decides there is no systemd user manager when it asks before the manager has joined the session bus.
