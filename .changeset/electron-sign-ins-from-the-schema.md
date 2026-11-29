---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron app's sign-in and certificate questions, and its answers, go both ways as lines the wire's schema names. A certificate travels as its chain, leaf first, and electron-host nests it into Electron's `issuerCert` for the app.
