# @domicile-desktop/manganese-browser

Manganese's browser UI: a page's address bar, menus, find bar, zoom and site
permissions, and the hooks that read its page's state.

`BrowserWindow` in
[`manganese-window-management`](../window-management/README.md)
composes these parts into a managed window. Each module is its own export,
named after its file in `src/`:

- **Parts:** `AddressBar`, `AppAddress`, `AppMenuBar`, `AppPopupMenu`,
  `FindBar`, `LinkTarget`, `PageBubble`, `PageMenu`, `PageProblem`,
  `PageTooltip`, `PageViews`, `ZoomPanel`.
- **Page state hooks:** `useShownPage`, `useLoading`, `useLoadProgress`,
  `useHistoryAvailability`, `useZoom`, `usePageIcon`, `usePageDescription`,
  `usePageFullscreen`, `usePageProblem`.
- **Browser and app window hooks:** `useAppMenuBar`, `useAppMessageBox`,
  `useAppPopupMenu`, `useAppWindowLooks`, `useAppWindowState`,
  `useBrowserProfile`, `useFileRequest`, `useMenuOpener`, `usePageMenu`,
  `useSitePermissions`, `useSitePrivacy`, `useZoomPopup`.
- **Logic:** `app-origin`, `browser-command` (`BROWSER_KEYS`, a browser
  window's keys), `media-devices`, `page-history`, `page-menu`, `zoom-steps`.

```ts
import { BROWSER_KEYS } from "@domicile-desktop/manganese-browser/browser-command";
```

A shell that renders this package scans its source for its CSS; see
[STYLING.md](../../../docs/guidelines/STYLING.md#setup-for-a-new-package).

## More

- [SHELL-BROWSER-WINDOWS.md](../../../docs/SHELL-BROWSER-WINDOWS.md)

## Test

```sh
bun run turbo test --filter @domicile-desktop/manganese-browser
```
