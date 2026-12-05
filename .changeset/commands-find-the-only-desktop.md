---
"domicile": minor
---

`domicile` commands, `domicile mcp` among them, find the desktop without
`DOMICILE_SOCK` when it is the only one answering in `$XDG_RUNTIME_DIR`. With
several desktops running they still ask for it.
