---
"@domicile-desktop/engine": patch
"domicile": patch
---

With `--domicile-debug-insecure` on the engine's command line, `domicile devtools` also sends `Runtime.evaluate`, so a shell developer can run script in the shell's page. The engine logs an error at start while it is on.
