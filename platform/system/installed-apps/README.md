# @domicile-desktop/system-apps

Installed applications and bookmarks for a shell's launcher, read through the
`apps`, `files`, `processes` and `dbus` namespaces of
the [`Domicile`](../../sdk/core/README.md) a shell is handed. The compositor
reads desktop entries, `mimeapps.list`, shared MIME info and icon themes
(`domicile.apps`), with the readers `domicile open`, the tray and
notifications use; this library searches, draws and names what it lists. Manganese's launcher
uses it (`shells/manganese/launcher/src/app-search.ts`), and the component library's
`AppChooser` and manganese's portal dialogs name applications with it.

## Usage

```ts
import { appIcons } from "@domicile-desktop/system-apps/app-icons";
import { findApps } from "@domicile-desktop/system-apps/find-apps";
import { installedApps } from "@domicile-desktop/system-apps/installed";

const apps = (await installedApps(domicile)).unwrapOr([]);
const icon = appIcons(domicile);
const editors = findApps(apps, "edit", 50);
```

## Modules

| Module | What it is |
| --- | --- |
| `./apps-desktop` | `AppsDesktop`: the slice of the `Domicile` the library calls. |
| `./installed` | The desk's applications a launcher lists: `domicile.apps.installed()` less `NoDisplay` ones. |
| `./find-apps`, `./bookmark` | The launcher's matching and ranking, by name, generic name and keywords; bookmarks and their Zod schema. |
| `./describe-apps` | Application IDs named by the desk (`domicile.apps.names`) and drawn in the config's icon theme, for a shell to say who asks. |
| `./omit` | Desktop file IDs left out, as globs. |
| `./app-icons` | Icon names resolved to `data:` URLs by `domicile.apps.icons`, at the size asked for, in `apps` or the contexts given, each name once and the names wanted together in one call. `themedIcons` says which icons are symbolic. Pass the theme `readIconTheme` reads. |
| `./favicon`, `./curl`, `./favicons` | A bookmark's icon: picked from the page, fetched with `curl`, kept and retried. |
| `./fake-desktop` | A desktop's `files`, `processes` and `dbus` over an in-memory tree, and `apps` from lists, for tests. Its Settings portal serves the icon theme it is given, and it records each icon query. `installedApp` makes an application to list. |

- Calls resolve `Result`s with the SDK's `SystemError`; a missing or
  unreadable file or directory is skipped, as the specs say.
- `./curl` needs `curl` on the desktop's `PATH`. Domicile's Nix package adds
  it.
- Launching stays with the shell: pass an application's `command`, or a
  `domicile.apps.openers(path)` opener's `command`, to `spawn`.

## Test

```sh
bun run turbo test --filter @domicile-desktop/system-apps
```

Desktop entries are parsed, and tested on recorded installs, in
`domicile_xdg::desktop_entry` (`platform/system/xdg`); icons are found in
`domicile_host::named_icons` (`platform/core/host`).
