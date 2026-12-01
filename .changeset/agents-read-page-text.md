---
"domicile": patch
---

Agents read a page's words with `browser_text`: plain text, a fraction of
`browser_snapshot`'s size, cut at 50,000 characters and read on with `from`.
`browser_snapshot` is cut at 50,000 bytes too, and marks invalid fields.
