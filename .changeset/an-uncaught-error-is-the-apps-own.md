---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

An uncaught exception in a sandboxed Bun process goes to the process's own listeners, as in plain Bun, so an Electron app keeps running past one as it does on Electron. SES's own listener exited the process, which closed VSCodium a few seconds after it opened. One that no listener hears still ends the process, now with exit code 1 instead of 255. Rejections nothing handles are reported as before.
