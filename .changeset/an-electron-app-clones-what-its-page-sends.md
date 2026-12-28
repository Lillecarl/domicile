---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

An Electron app can hand what its page sends it to a worker, `structuredClone` or `v8.serialize`, as on Electron: it gets the page's messages, a port's, `executeJavaScript`'s result and the debugger's as plain objects of its own, not proxies, which a clone refuses. Bruno creates and saves requests.
