---
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/engine": patch
"@domicile-desktop/sdk": patch
"domicile": patch
---

What the engine says of an Electron app's sessions (session call results, cookie changes, preconnects, service worker changes, loaded dictionaries and GPU updates) are lines the wire's schema names, so every line the engine sends an Electron app now is. A service worker's changes come as `service_worker_running_status`, `service_worker_registration_completed` and `service_worker_console_message` rather than one `service_worker` line. electron-host checks the cookies `cookies.get` gives against the schema. The zod generator reads an `int64` integer.
