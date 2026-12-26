---
"domicile": patch
---

An agent the user shares only certain windows with stays on the site each shared browser window was on when it was shared: it may navigate a shared window only within that site's origin (scheme, host and port), and `browser_eval` is refused on a shared window. Reading a shared window with `browser_text`, `browser_snapshot` or `browser_find` is unchanged, and a window shared with no address, a native window, and a full-control agent are unaffected.
