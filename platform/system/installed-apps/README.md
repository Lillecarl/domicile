# @domicile-desktop/system-apps

Installed applications and bookmarks for a shell's launcher, read through the
`apps`, `files`, `processes` and `dbus` namespaces of
the [`Domicile`](../../sdk/core/README.md) a shell is handed. The compositor
reads desktop entries, `mimeapps.list` and shared MIME info (`domicile.apps`),
with the readers `domicile open` uses; this library searches, draws and
names what it lists. Manganese's launcher
uses it (`src/launcher/app-search.ts`), and the component library's
`AppChooser` and manganese's portal dialogs name applications with it.

## Usage

```ts
import { appIcons } from "@domicile-desktop/system-apps/app-icons";
import { dataDirs } from "@domicile-desktop/system-apps/data-dirs";
import { findApps } from "@domicile-desktop/system-apps/find-apps";
import { installedApps } from "@domicile-desktop/system-apps/installed";

const dirs = (await dataDirs(domicile)).unwrapOr([]);
const apps = (await installedApps(domicile)).unwrapOr([]);
const icon = appIcons(domicile, dirs);
const editors = findApps(apps, "edit", 50);
```

## Modules

| Module | What it is |
| --- | --- |
| `./apps-desktop` | `AppsDesktop`: the slice of the `Domicile` the library calls. |
| `./data-dirs` | The XDG data directories, from the desktop's environment (`env -0`), where icons are. |
| `./installed` | The desk's applications a launcher lists: `domicile.apps.installed()` less `NoDisplay` ones. |
| `./find-apps`, `./bookmark` | The launcher's matching and ranking, by name, generic name and keywords; bookmarks and their Zod schema. |
| `./describe-apps` | Application IDs named and drawn by their entries, in the config's icon theme, for a shell to say who asks. |
| `./omit` | Desktop file IDs left out, as globs. |
| `./app-icons` | Icon names resolved to `data:` URLs (PNG, SVG, 128 KiB at most) by the icon theme spec: a theme, its `Inherits`, `hicolor`, then `pixmaps`, at the size asked for, in `apps` or the contexts given. `themedIcons` falls back to `<name>-symbolic` and says which icons are symbolic. Pass the theme `readIconTheme` reads. |
| `./favicon`, `./curl`, `./favicons` | A bookmark's icon: picked from the page, fetched with `curl`, kept and retried. |
| `./fake-desktop` | A desktop's `files`, `processes` and `dbus` over an in-memory tree, and `apps` from a list, for tests. Its Settings portal serves the icon theme it is given. `installedApp` makes an application to list. |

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
`domicile_xdg::desktop_entry` (`platform/system/xdg`).
