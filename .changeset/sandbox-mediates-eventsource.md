---
"domicile": patch
"@domicile-desktop/sandbox": patch
---

The runtime sandbox refuses an `EventSource`: it follows redirects itself, so checking its address wouldn't limit where it connects. It was charged only `eval`. `fetch` can stream instead.
