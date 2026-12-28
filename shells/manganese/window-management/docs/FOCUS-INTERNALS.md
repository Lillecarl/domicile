# Focus internals

How manganese implements the focus behavior in
[WINDOW-MANAGEMENT.md](WINDOW-MANAGEMENT.md).

## Pointer warping

- The page asks the engine to move the pointer with `warpPointer`, in page
  coordinates. The engine picks the monitor.
- Each warp carries every other shown window's frame as `onlyOver` and the new
  window's frame as `unlessOver`. The engine warps only while the pointer is
  over one of `onlyOver` and not over `unlessOver`. No other window shown: no
  warp is asked for.
- `WindowState.pressed` records the key press, so the page for the newly
  focused screen performs the warp.
- Code: `src/pointer-warp.ts` and `usePointerWarp.ts`.

## Browser-window focus

- The shell decides focus for both window kinds. For clients, the engine sends a
  cancelable `domicile-focus-requested` and the shell handles it.
  `focusedwindowchanged` reports where the keyboard went.
- The shell follows only the first `focusedwindowchanged`, which ends the
  replay to a new page even when it names the chrome, as on a fresh session.
  Later reports answer the shell's own asks, and a late one would undo a newer
  choice, such as a workspace switch (`WindowState.replayed`). A read at mount
  ends the replay only when it names a window.
- No window takes the keyboard until that replay ends (`Stage`'s `replayed`).
  A reloaded page draws its first windows before it puts the kept tree back,
  so its focused window may be on a workspace the user left. A key typed into
  that page would also select its window and show its workspace.
  The compositor can say who has the keyboard before `useWindows` listens. The
  agent seat list it sends next stays readable, so that list ends the replay too.
- A click in a `<webview>` sends no pointer or focus events to the shell. The
  element dispatches its own event, which the window listens for.
  `platform/core/engine/scripts/guard-webview-click.sh` tests this.
- The engine also sends that event when the page regains the keyboard, such as
  when the launcher opens, for the last focused guest. A window ignores it
  while its page can't be clicked: behind another tab or a desktop panel.
  Otherwise opening the launcher would move focus to that window's screen.
- The launcher gives focus back to nothing when it closes (`returnFocus`).
  base-ui would focus an element focused before some earlier panel, which can
  be another screen's `<webview>`, and that reads as a click in it.
  `useReclaimFocus` refocuses the focused window instead.
- A press on the bar, and a panel opened from it, leave focus on nothing the
  same way (`TopBar`, `PopoverReturnsFocus`).
- The engine reports a `<webview>` whose guest has focus as
  `document.activeElement` (patch
  `0011-domicile-let-a-guest-s-focus-reach-the-element-it-ha.patch`).
- A window that already has focus somewhere inside it does not refocus its
  page. This keeps the caret in the address bar.
- A window refocuses the page or Electron view that had focus last, or the one
  that asked for it (`WEBVIEW_FOCUS_REQUEST_EVENT`). Claude Desktop's prompt
  is in a view over its title bar page. A view asking never raises its
  window; only the window's own page does.
- When focus leaves a browser window, the window blurs its `<webview>`.
  Otherwise keys would stay in the guest and no other window would get them.

## Dragging over a client

- The pointer over a window goes to its client. While the modifier is held,
  windows get `pointer-events: none` and a transparent sheet on top catches
  the drag.
- The page reads modifiers from its own key events while a Wayland window has
  focus. While a `<webview>` has focus it uses the engine's `modifiers`
  message (`src/keyboard/useModifiers.ts`).
