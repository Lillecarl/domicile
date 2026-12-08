---
"@domicile-desktop/manganese-browser": patch
---

`browserCommandFor` matches a letter in either case and reads Shift from
`shiftKey`, so Ctrl+Shift+I and Ctrl+Shift+P work with Caps Lock on, and
Ctrl+I and Ctrl+P no longer match.
