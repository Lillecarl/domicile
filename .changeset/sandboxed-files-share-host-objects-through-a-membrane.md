---
"domicile": minor
"@domicile-desktop/sandbox": minor
---

The runtime sandbox passes the host's objects to each sandboxed file through one membrane, and reports a write to a shared host object (a global, a built-in module, what is read from them), an async hook or a diagnostics channel subscription as `eval`.
