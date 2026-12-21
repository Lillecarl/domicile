---
"@domicile-desktop/engine": patch
"domicile": patch
---

Under low memory the kernel kills pages before the shell: the shell's renderer takes the browser's own `oom_score_adj`, and pages keep Chrome's 300.
