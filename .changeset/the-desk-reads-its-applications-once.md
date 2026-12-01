---
"domicile": minor
"@domicile-desktop/engine": patch
"@domicile-desktop/sdk": minor
"@domicile-desktop/system-apps": major
"@domicile-desktop/sdk-component-library": patch
"@domicile-desktop/manganese-launcher": patch
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/manganese-portal-dialog": major
"@domicile-desktop/manganese-page-requests": patch
---

The compositor reads the desk's applications for a shell: `domicile.apps.installed()` lists every desktop entry with the argv that starts it, `domicile.apps.openers(path)` names what opens a file with the argv each opens it with, the application `domicile open` runs first, and `domicile.apps.defaults(type)` names `mimeapps.list`'s defaults. They are the readers `domicile open` uses, so the launcher's "Open with" and what Enter opens agree by construction rather than by two parsers kept alike.

`@domicile-desktop/system-apps` no longer parses desktop entries, `Exec` lines, `mimeapps.list` or shared MIME info: `desktop-entry`, `mime-apps` and `openers` are gone, `installedApps` takes only the desktop, and `findApps` searches the SDK's `InstalledApp`. A shell's `DialogDesktop` now needs `apps`. "Open with" now offers a text file of no known type the apps for text, as opening it does, and a `Terminal` application started from a notification on a desk with no terminal starts nothing rather than running with no terminal.
