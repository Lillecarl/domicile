---
"@domicile-desktop/sdk": minor
"@domicile-desktop/sdk-component-library": minor
"@domicile-desktop/manganese": minor
"@domicile-desktop/app-settings": patch
"@domicile-desktop/app-host": patch
"domicile": patch
---

A `theme` option overrides a shell's Panda tokens at run time:
`option.theme` in the SDK, `applyThemeOverrides` in the component library,
and `runManganese({ theme })` and `shell_options.theme` in manganese. The host
checks `theme` values the Settings app writes, and the Settings app shows a
`theme` option as set in the config file.
