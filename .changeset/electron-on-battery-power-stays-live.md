---
"@domicile-desktop/app-host-electron": patch
"domicile": patch
---

Electron apps read `powerMonitor.onBatteryPower` fresh each time, instead of the value it had when the app started.
