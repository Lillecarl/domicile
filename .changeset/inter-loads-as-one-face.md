---
"@domicile-desktop/sdk-component-library": patch
"@domicile-desktop/manganese": patch
---

`fonts/inter.css` loads Inter as one face, not one per script, so text in a new weight or size sets up one font instead of seven.
