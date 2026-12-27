---
"@domicile-desktop/sandbox": patch
"domicile": patch
---

An Electron app's `http.get` and `https.get` with `agent: false` work: Node's HTTP client makes the request's agent, which the runtime sandbox refused.
