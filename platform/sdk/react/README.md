# @domicile-desktop/sdk-react

React for a Domicile shell or app: mount it on the desktop, read the desktop
from context, and follow its state with hooks. See
[With React](/docs/WRITING-A-SHELL.md#with-react). Every hook's full
signature and docs ship in the package's `.d.ts`, so your editor shows them.

## Usage

```tsx
import { mount } from "@domicile-desktop/sdk-react/mount";
import { useFocusedWindow } from "@domicile-desktop/sdk-react/windows";

const Focused = () => <p>{useFocusedWindow() ?? "the shell"}</p>;

export const Shell = mount(Focused);
```

- `./elements`: JSX types for the engine's `<app>` and `<webview>`. Load
  them once with `/// <reference types="@domicile-desktop/sdk-react/elements" />`.
- `./mount`: `mount(App)` is a shell's `Shell` or an app's `main`. Draws `App`
  synchronously (the page draws nothing until `Shell` returns) in an element
  of its own with `display: contents`, under `StrictMode`, an error boundary
  that shows what threw, and `<DomicileProvider>`.
- `./nested-shell`: `<NestedShell shell>` runs another shell, such as an npm
  package's `Shell` or `runManganese()`, inside this one, on the same desktop.
  It sizes against the element it is placed in. Both shells see every window
  and bind keys, so draw windows and bind keys in only one of them.
- `./domicile-provider`: `<DomicileProvider domicile>`, `useDomicile()` (a
  shell's `Domicile`; throws under an app's) and `useAppDomicile()`.
- `./use-watch`: `useWatch(namespace, type, read)`, `read` again on each
  `type` event, via `useSyncExternalStore`. `read` must answer the same value
  until the event; the desktop's lists keep their identity between changes.
- `./watch-host`: `watchHost(subscribe, read, onValue)`, the same outside
  React: `onValue` with `read()` now and on each change, once the compositor
  has said.
- `./use-shell-options`: `useShellOptions(domicile, options)`, the values the
  config gives the shell's options.
- `./use-provided`: `useProvided(context, what)`, a context a provider above
  must set; throws naming `what` without one.
- `./use-requests`: `useRequests()` runs requests to a system service by key
  and says which are pending and which were refused.
- `./use-named-icons`: `useNamedIcons(domicile, names, icons, failure)`, the
  icons a lookup finds for `names`.
- `./superseded`: `superseded(error)`, whether a host request such as
  `searchFiles` failed only because a newer one replaced it.
- Hooks over the desktop's core state, each rerendering on change:
  - `./windows`: `useWindows`, `useFocusedWindow`
  - `./displays`: `useDisplays`
  - `./appearance`: `useAppearance`
  - `./session`: `useIdle`, `useLocked`
  - `./seats`: `useSeats`, the agents' seats
  - `./portals`: `useCapturing`, `useBoundShortcuts`, `usePortalWallpaper`
- `./portals`: `usePortalRequests(domicile)`, the open portal requests,
  oldest first, each with its own `answer`, for a shell that draws its own
  dialogs. See [Choosing dialogs](/docs/PORTALS.md#choosing-dialogs).
- Pointer lock and confinement for the window with the keyboard, whose
  client asked (see [Windows](/docs/WRITING-A-SHELL.md#windows)):
  - `./pointer-lock`: `usePointerLock(domicile.windows)`, once per shell.
  - `./pointer-confinement`: `usePointerConfinement(domicile, appId, box,
    granted)`, per window, with the box it is drawn at.
- Shared watches, for state a library watches (UPower, BlueZ, `pactl`):
  - `./shared-watch`: `sharedWatch(start)` runs one watch for every
    subscriber, from the first to the last.
  - `./use-shared-watch`: `useSharedWatch(watch)`, and `useDeskWatch(desk)`
    for a `perDesktop` watch (from `@domicile-desktop/sdk/per-desktop`) of
    the desktop above.
  - `./follow-devices`: `followDevices(domicile, subsystems, read, onValue)`
    reads `/sys` again whenever the kernel says a device of `subsystems`
    changed, and calls `onValue` when what it finds differs.
  - `./watch-presence`: `watchPresence(read, onPresent)` looks for hardware
    in `/sys` every 10 seconds; `isAbsent` says whether to hide for want of
    it.
  - The `system-*` packages' `/react` use these: `useBattery`,
    `useBluetooth`, `useNetwork`, `useAudio` and more.
- `./fake-domicile`: `<FakeDomicile fake>` for tests. `fake` is a
  `FakeDomicileHost` (`@domicile-desktop/sdk/fake-host`) the test drives;
  without it, a desktop no test drives.

## Dependencies

- `@domicile-desktop/sdk` for the desktop's types and `FakeDomicileHost`.
- `@cprussin/option-result` for the `Result`s of `watchPresence`,
  `useRequests` and `useNamedIcons`.
- `react` and `react-dom` are peers: the shell's own copies.

## Working on this package

For contributors to this repository. Shell authors don't need it.


```sh
bun run turbo test --filter @domicile-desktop/sdk-react
```
