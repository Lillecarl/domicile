---
"@domicile-desktop/benchmarks": patch
---

Every memory sample splits PSS into anonymous, file-backed and shared memory and records part of `/proc/meminfo`, and the summary tables the session's PSS less its file-backed part, so the session and whole-VM memory tables can be reconciled: session PSS charges each desktop for the program code it maps, which the whole-VM tables leave out as reclaimable.
