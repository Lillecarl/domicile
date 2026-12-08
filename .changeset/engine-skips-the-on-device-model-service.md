---
"@domicile-desktop/launch": patch
---

The engine no longer starts Chromium's on-device model service a few minutes
in, which kept about 100 MB for models the engine never runs.
