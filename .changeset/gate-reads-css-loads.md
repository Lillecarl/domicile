---
"@domicile-desktop/test-security": patch
---

The gate reads the addresses CSS loads (`url()`, `@import`, `image-set()`), escapes decoded, in style sheets, HTML a script writes and CSS in script strings, and names schemeless addresses as endpoints.
