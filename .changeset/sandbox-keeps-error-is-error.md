---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

A sandboxed process's unhandled emitter error is thrown as Bun's own again, not as "Error.isError is not a function": SES's lockdown dropped `Error.isError`, which Bun's `node:events` calls.
