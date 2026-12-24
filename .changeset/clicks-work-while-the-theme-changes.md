---
"@domicile-desktop/manganese": patch
"@domicile-desktop/sdk-component-library": patch
---

Clicks and hovers reach the page while the theme wipe plays. The wipe takes the old theme's frame away over the live page, so a shell that restyles it styles `::view-transition-old(root)` in place of `::view-transition-new(root)`.
