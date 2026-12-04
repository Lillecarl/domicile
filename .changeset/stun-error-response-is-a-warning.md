---
"@domicile-desktop/engine": patch
"domicile": patch
"@domicile-desktop/test-ci-workflows": patch
---

A STUN server that refuses a binding request is logged as a warning, not an error. The engine can now patch deps Chromium checks out on its own, such as WebRTC, from `platform/core/engine/deps/`.
