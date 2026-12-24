---
"domicile": patch
"@domicile-desktop/engine": patch
---

What an Electron app's page sends as it reloads or goes to another page (`pagehide`, `unload`, Node.js's `exit`) reaches the app. A `<webview>`'s `askForLogin()` settles when its page is stopped or crashes.
