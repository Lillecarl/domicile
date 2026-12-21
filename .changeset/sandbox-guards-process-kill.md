---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox and the security gate check `process.kill` as `native`: it signals any process the user owns, so a package now needs a grant for it. The sandbox checks every `process` member the gate hasn't cleared (`_kill`, `_debugProcess`) as `native` too, as the gate files it.
