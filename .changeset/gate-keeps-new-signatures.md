---
"@domicile-desktop/test-security": patch
---

After main moves, the security gate no longer posts a failure judged before a newer signature: the signature's own run posts its verdict, so a slow runner queue can't flip a signed pull request back to failing.
