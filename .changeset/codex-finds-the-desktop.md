---
"domicile": patch
---

`domicile` commands, `domicile mcp` among them, find the only desktop running
when `XDG_RUNTIME_DIR` is unset too, in the user's `/run/user/<uid>`, as Codex
starts its servers.
