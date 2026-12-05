---
"domicile": minor
"@domicile-desktop/engine": patch
"@domicile-desktop/sdk": minor
"@domicile-desktop/system-apps": major
"@domicile-desktop/sdk-component-library": patch
"@domicile-desktop/manganese-launcher": patch
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/manganese-bar-module-tray": patch
"@domicile-desktop/manganese-portal-dialog": major
---

The compositor names and draws the desk's applications for a shell: `domicile.apps.names(ids)` names app IDs by their desktop entries, as notifications do, `domicile.apps.icons(names, { contexts, size, theme })` finds icons by name as `data:` URLs with the lookup the tray and notifications use, and `domicile.apps.terminal()` names the terminal the desk's config sets.

`@domicile-desktop/system-apps` no longer reads icon themes or the desk's environment: `data-dirs` and `terminal` are gone, `appIcons` and `themedIcons` take no data directories and ask for the names wanted together in one call, and `describeApps` names apps by `domicile.apps.names`, so an app with no entry is drawn by the icon its id names. A shell's `DialogDesktop` now needs `apps.names`, `apps.icons` and `apps.terminal`. A tray item whose icon has no plain version falls back to its `-symbolic` one.
