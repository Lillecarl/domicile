---
"@domicile-desktop/sdk-component-library": patch
"@domicile-desktop/app-settings": patch
---

`/` and Ctrl+F go to Settings' search in a narrow window too, and each page of Settings opens at its top. `SearchField` calls `onReveal` for a key that goes to it while it is hidden.
