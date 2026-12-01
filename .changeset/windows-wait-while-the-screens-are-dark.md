---
"@domicile-desktop/compositor": patch
---

Windows stop drawing while every screen is dark: their frame callbacks wait,
as a hidden window's do, until a screen lights.
