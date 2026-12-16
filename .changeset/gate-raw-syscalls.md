---
"@domicile-desktop/test-security": patch
---

The gate reads raw system calls (`libc::syscall`, C++ `syscall`) by their number, and follows `extern crate … as …` aliases.
