---
"domicile": patch
"@domicile-desktop/system-apps": patch
---

A file that reads as text but whose type no app opens, such as a PEM key
(`application/x-x509-ca-cert`), opens as `text/plain`: `domicile open` runs
its default, and `openers` offers text/plain's apps. An app for the type
still comes first.
