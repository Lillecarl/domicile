---
"@domicile-desktop/engine": patch
"domicile": patch
---

Agents run JavaScript in the pages they reach: `domicile devtools` sends
`Runtime.evaluate`, and `domicile mcp` has a `browser_eval` tool. With only
some windows, an agent reaches only those; with the whole desktop, any page
and the shell's own.
