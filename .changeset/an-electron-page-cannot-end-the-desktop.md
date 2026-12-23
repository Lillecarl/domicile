---
"@domicile-desktop/engine": patch
"domicile": patch
---

An Electron app or its page can no longer crash the desktop with a deeply nested message, an empty cursor, `clearData` of only its cookies or downloads, `setCodeCachePath` on a session in memory, a DevTools answer from a deeply nested page, or a DevTools `Browser` method other than `Browser.getVersion`.
