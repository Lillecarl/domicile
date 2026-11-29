---
"domicile": patch
---

Remote desktop grants, remembered agents, saved wallpapers, `user-dirs.dirs`,
app types and defaults are found the same way everywhere: a relative or empty
`XDG_*_HOME`, or a relative entry of `XDG_DATA_DIRS` or `XDG_CONFIG_DIRS`, is
ignored, as the spec says, instead of being read against whatever directory
the desktop started in.
