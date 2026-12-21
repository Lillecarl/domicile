---
"@domicile-desktop/host": patch
"@domicile-desktop/launch": patch
"domicile": patch
---

`domicile send-shell` gives a busy shell 5 seconds to run a command, not 1, before calling it failed: on a loaded machine the shell ran commands late and the terminal said they failed.
