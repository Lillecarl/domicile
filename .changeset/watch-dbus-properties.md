---
"@domicile-desktop/sdk": minor
"@domicile-desktop/system-battery": patch
"@domicile-desktop/system-backlight": patch
---

`watchProperties` in `@domicile-desktop/sdk/desktop/dbus-properties` watches a D-Bus object's properties: what it read, then each change to them, read again after a compositor restart. The battery and the ambient light sensor watch theirs with it, and the sensor reports a level only when it changes.
