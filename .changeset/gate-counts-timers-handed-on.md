---
"@domicile-desktop/test-security": patch
---

The security gate counts a browser timer handed on under another name (`setTimeout.bind(null, code)`, `const t = setTimeout`, `(0, setTimeout)(code)`, `[code].forEach(setTimeout)`, `const { setTimeout: t } = window`), or the global object handed on whole (`const w = window`, `{ ...window }`), as `eval`: no reader sees what it is given.
