---
"@domicile-desktop/app-host-electron": patch
---

An Electron app's own requests from its main process (`net`, `session.fetch` and `net.WebSocket`) send the app's user agent, as Electron's do. They named Node, which sites such as claude.ai refuse as a bot.
