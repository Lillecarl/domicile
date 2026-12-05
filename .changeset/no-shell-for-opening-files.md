---
"@domicile-desktop/system-apps": patch
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/manganese-launcher": patch
"@domicile-desktop/manganese": patch
"@domicile-desktop/launch": patch
"@domicile-desktop/compositor": patch
"@domicile-desktop/app-host-electron": patch
"@domicile-desktop/shell-splash": patch
"domicile": patch
---

Tighter process and network access:

- Opening a file from the shell runs `xdg-open` directly, and finding an app's opener runs `domicile open --which` directly, with no `sh -c` in between. Programs the compositor starts now start in the home, so a relative path is from there.
- Fetching a web app's page and icons, and `domicile install`, follow only http and https, redirects included: a page can no longer point its icon at a local `file:`.
- `domicile power-off`, `reboot` and `log-out` start `systemctl` and `loginctl` by name.
- Screen recording runs only the `domicile-recorder` beside the compositor, never one from the `PATH`.
- The splash screen ignores a supervisor pid that is not a single process, so a bad `progress.json` can never stop every process the user owns.
