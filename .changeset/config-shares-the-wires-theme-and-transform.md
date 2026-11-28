---
"@domicile-desktop/sdk": minor
"@domicile-desktop/app-settings": patch
"domicile": patch
---

The config reads its theme and display rotations as the wire's own `Theme` and `DisplayTransform`, so the two cannot drift. In `@domicile-desktop/sdk/config`, `ThemeMode` is now `Theme` and `Transform` is now `DisplayTransform`, and `@domicile-desktop/sdk/config-schema`'s `themeModeSchema` and `transformSchema` are now `themeSchema` and `displayTransformSchema`.
