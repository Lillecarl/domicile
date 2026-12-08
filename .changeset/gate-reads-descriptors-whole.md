---
"@domicile-desktop/test-security": patch
---

The security gate reads a property descriptor's last `value`, counts one it can't pin (a spread, a built key, an accessor of the descriptor's own) as unknown, and reads what an arrow getter returns as what it stores.
