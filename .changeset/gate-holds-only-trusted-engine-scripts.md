---
"@domicile-desktop/test-security": patch
---

The security gate no longer holds the engine's guards and tests, which run only on crux's sandbox runners. It holds `platform/core/engine/build/`, the scripts crux's trusted runners and the release job run (applying the patch series, pinning a release). The DRM probe and docs media capture run on the sandbox too.
