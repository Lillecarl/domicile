---
"@domicile-desktop/test-security": patch
---

The security gate now holds an unknown native system call by default: a `libc::`
function the Rust reader's other rules don't classify (minus a reviewed list of
harmless ones such as `getpid` or `clock_gettime`), a sensitive `rustix`
privilege, namespace or mount wrapper, a raw `syscall` that sends a signal
through a pidfd, and a curated set of sensitive libc calls added in engine C++.
So a new privilege, namespace, mount, kernel-module, executable-memory,
cross-process or signal call is caught and needs a signed policy entry, without
first being added to a blocklist.
