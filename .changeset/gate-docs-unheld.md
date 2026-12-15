---
"@domicile-desktop/test-security": patch
---

The security gate no longer holds its own Markdown (`tools/security-gate/**/*.md`): nothing runs it, and edits next to a held hunk kept voiding signatures.
