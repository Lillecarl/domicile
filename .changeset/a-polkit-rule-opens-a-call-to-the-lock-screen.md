---
"domicile": minor
---

A machine's owner can let the lock screen make more D-Bus calls and hear more D-Bus signals with polkit rules, for the actions `org.domicile.lock.dbus-call` and `org.domicile.lock.dbus-match`. On NixOS, set `programs.domicile.lockRules`. Nothing changes without one.
