# @domicile-desktop/app-host-electron

Runs an installed Electron app's main process on Domicile, so the app uses
the desktop's engine instead of the Electron it bundles. Design:
[ELECTRON-APPS.md](/docs/architecture/ELECTRON-APPS.md).

## Usage

`domicile open --electron` runs it, on the engine's own Node
([`distro/electron-host`](/distro/electron-host)):

```sh
electron-host /usr/lib/claude-desktop/resources [app arguments…]
```

1. Mirrors the install's `resources/` under
   `$XDG_CACHE_HOME/domicile/electron/<key>/`: every `*.asar` extracted, the
   rest linked (`src/mirror.ts`, `src/asar.ts`).
2. Reads the app's `package.json` (`src/app-package.ts`).
3. Answers `require("electron")` with the stand-in (`src/electron/`) and
   sets `process.type`, `process.resourcesPath` and
   `process.versions.electron` as Electron does.
4. Runs the app's `main`, then fires `app`'s `ready`.

## What the stand-in covers

Electron's main-process modules, one file each in `src/electron/`: windows and
views, IPC, menus, dialogs, sessions, notifications, the tray and more. What is
missing or differs: [ELECTRON-APPS.md](/docs/architecture/ELECTRON-APPS.md).

## Testing

```sh
bun run turbo test --filter=@domicile-desktop/app-host-electron
bun run turbo run test:nix --filter=@domicile-desktop/app-host-electron   # VM tests, needs nix and KVM
```

`tests/vm/` runs Electron apps on a tty desktop's pinned engine in NixOS VMs.
See [the e2e harness](../../../tools/testing/harnesses/e2e/README.md#nix-and-vm-tests).

`src/__integration__/` runs the host on a fixture app in a child process.
