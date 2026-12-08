---
"@domicile-desktop/test-security": patch
---

The gate refuses host power handed on anywhere but the Electron host's host-hand-offs.ts and the sandbox's host-globals.ts, which do only that, whatever a policy lists. It now also reads the global object, a loader, or a built-in module's member by an unpinned key handed on as host power, follows a local name for a built-in module's object to a write through it, follows a loader through more members or a bind, counts an import of either anywhere but its fixed callers by any specifier ending in its name, and holds changes to those files, their callers, the files they hand host objects to, and the configs that could alias an import of one.
