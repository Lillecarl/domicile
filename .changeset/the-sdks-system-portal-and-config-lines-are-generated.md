---
"@domicile-desktop/sdk": patch
---

The SDK reads the compositor's system call answers, its `portal_requests` push and its `config_overrides` answer with schemas generated from the wire's schema, rather than ones written by hand. The zod generator writes single lines of a union for that, so a page still bundles only what it reads. A system answer's missing value is now `undefined` rather than `null`, as the rest of the wire reads it.
