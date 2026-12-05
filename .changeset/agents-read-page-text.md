---
"domicile": patch
---

Agents read a page's words with `browser_text`: plain text, a fraction of
`browser_snapshot`'s size, with what a page lays out inline kept on its line,
cut at 40,000 characters and read on with `from`. `browser_snapshot` is cut at
40,000 bytes too, and marks invalid fields.
