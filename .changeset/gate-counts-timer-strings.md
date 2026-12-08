---
"@domicile-desktop/test-security": patch
---

The security gate counts a timer given anything but a surely-a-function value (`setTimeout(code)`, `setTimeout("a" + b)`) as `eval`: a browser runs it as code.
