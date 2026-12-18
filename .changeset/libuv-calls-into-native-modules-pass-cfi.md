---
"@domicile-desktop/engine": patch
"domicile": patch
---

A native module's work queued on libuv (NAN's AsyncWorker, for one) no longer crashes the official engine's program run as Node. Nor does `process.report.getReport()`, which detect-libc calls to pick a native module's build.
