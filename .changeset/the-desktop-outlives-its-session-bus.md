---
"@domicile-desktop/engine": patch
"domicile": patch
---

Restarting the session bus, as `systemctl --user restart dbus` does, no longer ends the desktop once a key was pressed. On a computer with dconf, the engine's GLib connection to the bus ended it.
