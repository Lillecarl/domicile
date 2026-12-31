---
"domicile": minor
---

A machine's owner can let the lock screen make more D-Bus calls with polkit rules, for the action `org.domicile.lock.dbus-call`. On NixOS, set `programs.domicile.lockRules`. Nothing changes without one.
