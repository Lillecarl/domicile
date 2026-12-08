---
"@domicile-desktop/test-security": patch
"@domicile-desktop/sdk": patch
---

The security gate now bundles the engine's `domicile_layer.js` from the SDK's sources itself, with main's copy of the SDK's generator (which the gate now holds), and refuses the change unless the checked-in file matches. It no longer trusts a test the pull request could change. The SDK's config types are read like any other code, so the SDK's policy lists the default block-list addresses they name.
