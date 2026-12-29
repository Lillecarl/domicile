# Browser windows in a shell

`<webview>` is a tag built into the engine. It shows a web page in its own
browsing context. A browser window in a shell is an address bar you draw over a
`<webview>`. Manganese's is
[`BrowserWindow.tsx`](/shells/manganese/window-management/src/BrowserWindow.tsx).

Part of [WRITING-A-SHELL.md](WRITING-A-SHELL.md). Extensions are in
[SHELL-EXTENSIONS.md](SHELL-EXTENSIONS.md).

Each example is in React and in plain JavaScript. React ignores `on…` props on
`<webview>`, as on `<app>`, so the React examples listen in an effect, on a
ref to the element. They leave out the imports of React's own hooks and of
`useDomicile`, from `@domicile-desktop/sdk-react/domicile-provider`.

## The engine owns browser windows

The browser holds each browser window's page, so it outlives your document.
After `domicile load-shell`, the new shell gets every window with its scroll,
form input, history and playing media intact.

<!-- tab: React -->

```tsx
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import { useWatch } from "@domicile-desktop/sdk-react/use-watch";

const BrowserWindows = () => {
  const { browser } = useDomicile();
  const windows = useWatch(browser, "change", () => browser.windows) ?? [];
  return (
    <>
      {windows.map(({ id }) => (
        // React sets `window` before the view enters the document.
        <webview key={id} window={id} />
      ))}
      <button onClick={() => browser.open("https://example.com")}>+</button>
    </>
  );
};
```

<!-- tab: JavaScript -->

```js
const drawn = new Map();

const show = () => {
  const windows = domicile.browser.windows ?? [];
  for (const [id, view] of drawn) {
    if (!windows.some((window) => window.id === id)) {
      view.remove();
      drawn.delete(id);
    }
  }
  for (const { id } of windows) {
    if (!drawn.has(id)) {
      const view = document.createElement("webview");
      view.setAttribute("window", id); // before append
      document.body.append(view);
      drawn.set(id, view);
    }
  }
};
show();
domicile.browser.on("change", show);

plus.addEventListener("click", () => {
  domicile.browser.open("https://example.com");
});
```

<!-- /tabs -->

- **`browser.windows`** is the whole list, oldest first, `undefined` until
  the engine lists it. `browser.on("change")` fires when a window opens, closes,
  navigates or changes title. A window you have not drawn is new; a missing
  one was closed. Each has `id`, `url` and `title`. An extension's popup
  window also has `popupWindow`, and a tab an extension moved into a window of
  its own has `extensionWindow` ([SHELL-EXTENSIONS.md](SHELL-EXTENSIONS.md)).
  `width` and `height` are the size an extension's popup window or a page's
  `window.open()` asked for, such as a call's small window; 0 on an axis it
  left unset. Manganese floats a window with either at that size.
- **`browser.open(url)` and `browser.close(id)`** are for your own
  UI. The result arrives in the next list. Other windows open without you
  ([New windows](#new-windows)). A page may ask to stay before it closes
  ([Close requests](#close-requests)).
- **`browser.restoreClosed(id)`** opens closed window `id` again, as a
  browser's reopen closed tab does: a new window, with a new id, in the
  profile, partition and app it was in, with its back and forward history.
  It resolves the new id, listed next, or `undefined` for a window the engine
  kept nothing of: one never closed or restored already, past the 25 newest,
  private, an extension's popup window, DevTools, an Electron app's or app
  module's window, or one that never showed a page. Manganese's `reopen`
  uses it.
- **`browser.openApp(url, { id, reuse })`** opens an app window, as `domicile
  open --app` does, for your own launcher. It is listed with `isApp: true` and
  `appId: id` ([New windows](#new-windows)). With an `id`, `AppReuse.Focus`
  (`AppReuse` is in `@domicile-desktop/sdk/desktop/browser`) brings that app's open window to the front instead (its `<webview>` fires
  `domicile-focus-request`), and `AppReuse.Navigate` also loads `url` in it.
  The engine matches the window, so two quick calls never open two.
- **`browser.countMatches(id, selector)`** counts the elements matching a CSS
  selector in window `id`'s page, as a `<webview>`'s `countMatches` does. A
  hidden window answers.
- **`browser.nextMatchCount(id, selector, count)`** answers that count once it
  is no longer `count`, as a `<webview>`'s `nextMatchCount` does: follow a
  count without a timer.
- **`browser.clickMatch(id, selector)`** clicks the first shown element matching
  a CSS selector in window `id`'s page, as a `<webview>`'s `clickMatch` does,
  and resolves whether one matched.
- **`browser.elementAt(id, x, y)`** finds the element at a point of window
  `id`'s page ([Page elements](#page-elements)).
- **`browser.hintTargets(id)`** lists the links and controls shown in window
  `id`'s page, for labels a user types to press one, as Vimium draws. Each has
  a `ref`, a `box` in CSS pixels from the page's top-left corner, and whether
  it is a `link`. Iframes and shadow trees count; what is scrolled out of view,
  covered or disabled does not. Ask again after the page scrolls or changes.
- **`browser.pressTarget(id, ref, { newWindow })`** presses one of those as the
  user's own click does, and resolves whether it was still there. `newWindow`
  opens a link in a new browser window.
- **Set `window` before the view enters the document.** The engine reads it
  once, when the view connects. A window shows in one view at a time: a second
  view naming it stays empty, so never remount the view drawing it.
- **`<webview unseen>`** says nobody sees the page where you draw it, such
  as a hidden workspace's window laid out under your wallpaper so an agent
  can work in it. Its popups, such as a `<select>`'s list, draw over the whole
  desk, so the engine draws none while it is set: an agent's stays open for
  the agent, and the user's own closes. Remove it once the page is seen.
- **A `<webview>`'s `frozen`** stops its page drawing while the view keeps
  showing the page's last frame, scaled with the element. Set it on windows
  you animate but need not keep live, such as under an overview, so the
  animation never waits on their pages. The page reads as hidden until you
  set it back to `false`. Freeze a page while it is shown: a page hidden for
  a while may have no frame left to draw.
- **A `<webview src="…">` with no `window`** is your own page, such as an
  extension's popup or a preview. It closes with your document.

## Page elements

A `<webview>` finds elements of its page, for a picker like a browser's
developer tools have. Points and boxes are CSS pixels from the page's top left,
whatever its zoom.

<!-- tab: React -->

```tsx
import {
  WEBVIEW_OUTLINES_EVENT,
  WEBVIEW_PICK_EVENT,
  WEBVIEW_PICK_HOVER_EVENT,
} from "@domicile-desktop/sdk/webview-element";

const [box, setBox] = useState<DOMRectReadOnly>();
const [outlines, setOutlines] = useState<DomicilePageOutlines>();
useEffect(() => {
  const view = viewRef.current; // the <webview>
  if (view) {
    const hovered = () => {
      setBox(view.pickHover()?.box); // undefined once the pointer is on nothing
    };
    const picked = (event: DomicilePickEvent) => {
      const { ref, similar } = event.element();
      view.stopPicking();
      view.outline([ref], similar);
    };
    const outlined = () => {
      setOutlines(view.outlines()); // { elements, matches, total }
    };
    view.addEventListener(WEBVIEW_PICK_HOVER_EVENT, hovered);
    view.addEventListener(WEBVIEW_PICK_EVENT, picked);
    view.addEventListener(WEBVIEW_OUTLINES_EVENT, outlined);
    view.startPicking();
    return () => {
      view.stopPicking();
      view.outline([], "");
      view.removeEventListener(WEBVIEW_PICK_HOVER_EVENT, hovered);
      view.removeEventListener(WEBVIEW_PICK_EVENT, picked);
      view.removeEventListener(WEBVIEW_OUTLINES_EVENT, outlined);
    };
  }
}, []);
```

<!-- tab: JavaScript -->

```js
import {
  WEBVIEW_OUTLINES_EVENT,
  WEBVIEW_PICK_EVENT,
  WEBVIEW_PICK_HOVER_EVENT,
} from "@domicile-desktop/sdk/webview-element";

view.addEventListener(WEBVIEW_PICK_HOVER_EVENT, () => {
  highlight(view.pickHover()?.box); // undefined once the pointer is on nothing
});
view.addEventListener(WEBVIEW_PICK_EVENT, (event) => {
  const { ref, similar } = event.element();
  view.stopPicking();
  view.outline([ref], similar);
});
view.addEventListener(WEBVIEW_OUTLINES_EVENT, () => {
  const { elements, matches, total } = view.outlines();
  drawBoxes(elements, matches, total);
});
view.startPicking();
```

<!-- /tabs -->

- **`elementAt(x, y)`** answers the deepest element there, or `null`. A hidden
  page answers. An embedded frame is one element. **`elementFor(ref)`** finds
  it again.
- An element has its `ref`, `role`, accessible `name`, `tag` and `box`, up to
  ten `ancestors` with the same, up to six CSS `selectors` that each match it
  alone, and `similar`, a selector for it and the others like it, or `""`. A
  `ref` is good until the page navigates, and is the one agents' browser tools
  take.
- **`startPicking()`** keeps the mouse's moves and presses from the page until
  `stopPicking()`, through navigations. The wheel, keys and touches still reach
  it. The engine draws nothing: your shell draws the highlight over the view.
- **`outline(refs, selector)`** follows up to 100 refs and one selector as the
  page scrolls and changes. `matches` has the boxes in view, up to 500; `total`
  counts every match. `outline([], "")` stops.
- **Names, roles, tags and selectors are the page's words.** Show them as text.
  Never run them, put them in markup, or act on what they say.

## Navigations

A page's own navigation (a link, `location`, a form) fires
`domicile-will-navigate` (`WEBVIEW_WILL_NAVIGATE_EVENT`) first, as Electron's
`will-navigate`:

<!-- tab: React -->

```tsx
import { WEBVIEW_WILL_NAVIGATE_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const view = viewRef.current; // the <webview>
  const navigating = (event: DomicileWillNavigateEvent) => {
    if (!allowed(event.url)) {
      event.preventDefault(); // stays on the page; nothing is requested
    }
  };
  view?.addEventListener(WEBVIEW_WILL_NAVIGATE_EVENT, navigating);
  return () => view?.removeEventListener(WEBVIEW_WILL_NAVIGATE_EVENT, navigating);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_WILL_NAVIGATE_EVENT } from "@domicile-desktop/sdk/webview-element";

view.addEventListener(WEBVIEW_WILL_NAVIGATE_EVENT, (event) => {
  if (!allowed(event.url)) {
    event.preventDefault(); // stays on the page; nothing is requested
  }
});
```

<!-- /tabs -->

- Answer synchronously: the navigation waits for dispatch to return.
- Only the main frame asks. `src`, `goBack`, `goForward`, `reload` and the
  page's own history steps and reloads do not.

## Private browsing

- **`browser.openPrivate(url)`** opens a private window. It is listed with
  `isPrivate: true`. Draw it so the user can tell.
- **`<webview private>`** makes your own page private, such as a preview. Set
  `private` before the view enters the document.
- A private page is in the default private profile, off the record: its
  cookies, cache and storage stay in memory, shared by every page of that
  profile and none of the user's others.
- Private data ends when the profile's last page closes, whether a private
  window or a `<webview private>`. The next private page starts empty.
- A private window's new windows are private too.
- Only the extensions switched on in the private profile see its pages.
- An agent's screenshot blacks out every private page, popups included. Mark
  whatever else shows one, such as its title, icon, address or history,
  `data-domicile-private`, and it is blacked out too, and left out of an
  agent's `browser_snapshot` of your page. What the mark covers is what the
  element draws: its box and its descendants', shadows and outlines
  included, such as a dot hung off an icon's corner, and nothing while it is
  not drawn, under `opacity: 0` or `visibility: hidden`. A mark in a closed
  shadow root is not found.
  [Agents](AGENTS.md)

## Browser profiles

A browser profile is a set of sign-ins, site data and extensions, from the
config's `browser.profiles`. See
[BROWSER-PROFILES.md](architecture/BROWSER-PROFILES.md).

- **`browser.profiles`** lists them, each with its `id`, `name`, `color`,
  `isPrivate`, and whether it `isDefault` or `isDefaultPrivate`.
  `browser.on("profilesChange")` fires when it changes.
- Every browser window is listed with its `profile` id, a site's app window
  (`browser.openApp`) included. An app module's or Electron app's window has
  `undefined`.
- **`browser.open(url, { profile })`** and
  **`browser.openApp(url, { profile })`** open a window in `profile`. Without
  one, it opens where its site goes: the most specific of the config's `browser.sites` and the pinned sites that
  matches `url`, or the default profile. **`browser.profileFor(url)`** resolves
  to that profile's id, and **`browser.siteFor(url)`** to the site that
  matched, or `undefined`.
- **`browser.pin(site, profile)`** opens a site in a profile from
  now on, as a profile menu's pin does. The engine keeps the pin across
  restarts and lists it in the profile's `pinnedSites`. The config wins: a
  site in its `browser.sites` is in the profile's `configSites` and the pin is
  refused. Pinning to the default profile removes the pin.
- **`<webview profile="work">`** puts your own page in one. Set it before the
  view enters the document.
- **The engine moves pages between profiles.** When the user takes a window
  to a site of another profile with a link, the address bar or back and
  forward, the page moves there in place. A page you moved by hand stays
  while it stays on the same site. Redirects, a page's own script and pages
  with an opener stay where they are, so a sign-in finishes where it started.
- **`browser.reopen(id, profile)`** moves window `id` to
  `profile`, for the user picking a profile. The page reloads there.
- **A moved window keeps its id.** Its `<webview window>` shows the new page
  on its own, and the next list shows its new `profile`. The back and forward
  list comes along as addresses. Form input does not, and anything the old
  page was asking, such as a permission, is withdrawn.
- A page's new windows, with an opener or not, open in the page's profile. A
  private page never moves on its own.
- A profile the desk no longer has opens in the default one, or the default
  private one for a private page.

## Partitions

A partition is storage of its own (cookies, cache, IndexedDB), apart from the
user's and every other partition, like a separate browser profile:

- **`<webview partition="persist:work">`** keeps it on disk across restarts.
  **Any other name** keeps it in memory until the engine exits. No
  `partition` is the user's own storage. Set it before the view enters the
  document.
- **`browser.open(url, { partition })`** opens a window in one. It is listed
  with its `partition` (`""` for none).
- Pages and windows with the same name share it. Their new windows keep it.
- `private` with a partition is in memory, apart from other private pages.
- A page in a partition cannot show notifications. Chromium denies them
  outside a site's own storage.
- `persist:` with no name is refused: the view stays empty, and
  `browser.open` throws a `TypeError`.

## Basics

- `goBack`, `goForward`, `stop` and `reload` are element methods.
- `goBackInNewWindow` and `goForwardInNewWindow` open a new browser window
  with a copy of the view's history and take the step there, as a middle
  click on Chrome's back button does. The view stays on its page. A private
  view's window is private.
- **`history()`** lists the pages behind and ahead of the current one, each
  side nearest first, with each page's `id`, `url`, `title` and `favicon` (a
  `data:` URL, or `""`), for a back or forward menu like Chrome's.
  `goToHistoryEntry(id)` goes to one; `goToHistoryEntryInNewWindow(id)` goes
  there in a new window, as `goBackInNewWindow` does. An `id` gone from the
  history does nothing. Manganese lists them on a long press or right click
  on Back or Forward.
- `src` is reflected: setting the property or the attribute navigates. A view
  drawing a browser window does not send `src` on connect, since the page is
  already loaded.
- Give it a size. Its intrinsic size is 300×150.
- **Hide a window with `display: none`** on the view or an ancestor, and keep
  it mounted. Its page is then hidden like a background tab:
  `document.visibilityState` is `hidden`, timers slow and nothing paints.
  Showing the view shows the page. The page hears a hide 100ms late, so a
  view that is shown again within that time never reads `hidden`.
- **Hidden pages are unloaded while memory is short**, much as Chrome unloads
  tabs: a window no `<webview>` shows, or whose view is not rendered
  (`display: none`). The engine unloads one every five seconds, the one hidden
  longest first. A page stays for ten minutes after it is hidden, while it
  plays audio, records, is captured or holds what the user typed, and in an app
  window. An unloaded window `isDiscarded`, and keeps its history and scroll;
  its page loads when a `<webview>` shows it. To extensions the unloaded page's
  tab closes and a new one opens.
  - `browser.discard(id)` unloads a hidden one now.
  - `browser.on("memoryShort", (ids) => …)` hands the choice to your shell:
    while it listens, the engine unloads nothing. `ids` are the windows it
    would unload, hidden longest first.
- **`pid` is the renderer process a window's page is in**, for a system
  monitor that shows what each window or app module uses. It is `undefined`
  while the page has none, as when unloaded or crashed. Pages of one site can
  share a renderer, a cross-site frame has its own, and a page can change
  renderer as it navigates. An app module has no `browser`: it reads
  `domicile list-windows --json`.
- **Lay out a hidden window while it `isCaptured`.** A screenshot, a picker's
  preview, a screen cast of the page alone or an agent's
  `Page.captureScreenshot` sets it, and `browser.on("change")` fires. A page
  with no layout box draws nothing, so the capture would get no frame.
  Manganese draws a hidden tab under the shown one meanwhile, and a window on
  a workspace no screen shows under the wallpaper.
- **Mark a window while it `isShared`.** A page shares it, as on a call:
  `getDisplayMedia()` of the window alone, until the share ends.
  `browser.stopSharing(id)` ends it, and the page hears its tracks end. A
  share the desktop casts, such as a native app's or a whole screen, is in
  `portals.capturing` instead ([PORTALS.md](PORTALS.md)).
- **Lay out the hidden browser windows an agent may drive**, as for a
  capture: an agent's click at an element of a page never laid out misses it.
  Agents open their windows on a workspace nobody is looking at. A browser
  window an agent opened names its seat in `agent`, and a seat in
  `domicile.seats` `holds` the window its keyboard is in, by the engine's id.
  Manganese lays out, under the wallpaper, the hidden browser windows a seat
  holds and those an agent opened, while any agent is let in: a seat let in
  again holds nothing until its keyboard is in a window, which it moves there
  only after its first click. The user's own hidden windows are not laid out.
- **`toplevelId`** is the window's identifier on
  `ext-foreign-toplevel-list-v1`, for a capture tool, as a native window's is
  ([WRITING-A-SHELL.md](WRITING-A-SHELL.md#windows)). It is `undefined` until
  the compositor lists the window.
- `domicile://` addresses, and `blob:` URLs the shell created, show
  `about:blank#blocked`. A guest on the shell's origin could control the
  compositor.
- The page is a guest with no parent frame, so sites that send
  `X-Frame-Options: DENY` or `frame-ancestors 'none'` still load.
- Pointer events, focus and keys inside the guest do not reach your page. The
  element reports what you need through properties and events.
- All `<webview>` events bubble, so one listener on your window frame covers
  them. In JSX, bind them with `addEventListener` on a ref.
- **`view.countMatches(selector)`** resolves with how many elements in the
  page's main document match a CSS selector, read where the page's script
  cannot change the answer. A hidden page answers. It throws `SyntaxError` for
  a bad selector, and rejects with `InvalidStateError` before the view has a
  page or when the page gave no number, as when it navigated first.
- **`view.nextMatchCount(selector, count)`** resolves with that count once it
  is no longer `count`: at once when it already differs (`-1` asks for it now),
  else when the page changes it. The page is watched, not read on a timer, so
  nothing runs while the count stands still. Ask again with each answer to
  follow it. Only a change to the document is heard, so a selector on state
  alone, such as `:hover`, may not answer. It throws as `countMatches` does, and rejects when the page went
  first, as when it navigated.
- **`view.clickMatch(selector)`** clicks the first shown element in the page's
  main document that matches a CSS selector, as a press of the mouse's main
  button on it does: scrolled into view, it gets `pointerdown`, `mousedown`,
  `pointerup`, `mouseup` and `click`, which the page hears as untrusted events.
  A hidden page is clicked too. It resolves whether an element matched, throws
  and rejects as `countMatches` does.

### Logins

Fill an app's login from the user's password manager extension, which fills
only pages:

- **`view.loginForm()`** finds the login form a page shows: which fields it has,
  and the https address the engine loaded it from, or `""` for the page's own
  form with no such address. `null` for none.
- **`view.fillLogin({ username, password })`** types a login in the form
  `loginForm()` last found. It resolves `false`, with nothing typed, when the
  page went elsewhere since, or no longer shows a field you name.
- **`view.askForLogin(request)`** shows a login form the engine serves itself, at
  an https address of your choosing, by which the password manager matches
  logins. It resolves what the form holds once filled, or once the user types in
  it and presses its button or Enter.
  - Use a view of its own, with no `window`, on `about:blank`. It loads nothing
    else afterward, and its pages stay out of the history.
  - Focus the view first: password managers fill the active tab.
  - Name a site's address only when `loginForm()` gave it to you. For an app with
    none, use an address no site can have, such as
    `https://org-gnome-geary.domicile-app/`, with hyphens for the app id's dots.
- For GTK and Qt apps, `windows.loginForm()` and `windows.fillLogin()` do the same
  over the accessibility bus. See
  [Page API](SHELL-SYSTEM-ACCESS.md#page-api).

```js
const form = await app.loginForm(); // an Electron app's <webview>
if (form !== null) {
  view.focus();
  const login = await view.askForLogin({
    url: form.url || "https://com-example-app.domicile-app/",
    title: "Example",
    submit: "Fill in",
    ...(form.username && { username: "Username" }),
    ...(form.password && { password: "Password" }),
    style: "input { font: inherit }",
  });
  if (login !== null) await app.fillLogin(login);
}
```

## State: history, loading, address

Each piece of state is a property on the element. Its event carries no data
and only says to reread. Read once on mount too: a shell that mounts mid-load,
or a React shell whose listeners attach after the first commit, otherwise shows
stale state.

| Property | Event | Meaning |
|---|---|---|
| `canGoBack`, `canGoForward` | `domicile-history-change` | Whether back and forward would move |
| `loading` | `domicile-loading-change` | Whether the page is loading, as a browser's spinner shows. Same-document navigations (fragment, `pushState`) do not count |
| `loadProgress` | `domicile-load-progress-change` | How far the page has loaded, from 0.1 to 1. Read it only while `loading` |
| `url`, `security` | `domicile-page-change` | The address the page is at, and its connection security |
| `zoom` | `domicile-zoom-change` | Zoom factor; 1 is 100% |
| `favicon` | `domicile-favicon-change` | Icon as a `data:` URL, or `""` |
| `description` | `domicile-description-change` | The page's `<meta name="description">`, trimmed and cut to 4096 bytes, or `""` |
| `targetUrl` | `domicile-target-url-change` | The link under the pointer, or `""`. The engine draws no status bubble; manganese's is `shells/manganese/browser/src/LinkTarget.tsx` |
| `tooltip`, `tooltipX`, `tooltipY` | `domicile-tooltip-change` | The tooltip under the pointer, such as a `title`, cut to 4096 bytes, or `""`, and where the pointer was when it appeared, in the element's CSS pixels. A new one appears after Chrome's 500 ms delay. The engine draws no tooltip; manganese's is `shells/manganese/browser/src/PageTooltip.tsx` |
| `findMatches`, `findActiveMatch` | `domicile-find-change` | Find-in-page results |
| `contentWidth`, `contentHeight` | `domicile-content-size-change` | The size an `extensionpopup` view's page sized itself to |
| `pageFullscreen` | `domicile-page-fullscreen-change` | Whether the page is fullscreen; see [Fullscreen](#fullscreen) |
| `wakeLock` | `domicile-wake-lock-change` | Whether the page keeps the screens on: its own `navigator.wakeLock`, or a video playing. Manganese's keep awake eye names the site |
| `renderProcessGone`, `renderProcessExitCode` | `domicile-render-process-change` | Why the page's renderer went away, or `""`; see [Crashed pages](#crashed-pages) |

<!-- tab: React -->

```tsx
import { WEBVIEW_HISTORY_CHANGE_EVENT } from "@domicile-desktop/sdk/webview-element";

const [history, setHistory] = useState({ back: false, forward: false });

useEffect(() => {
  const view = viewRef.current; // the <webview>
  const readHistory = () =>
    setHistory({
      back: view?.canGoBack ?? false,
      forward: view?.canGoForward ?? false,
    });
  readHistory();
  view?.addEventListener(WEBVIEW_HISTORY_CHANGE_EVENT, readHistory);
  return () =>
    view?.removeEventListener(WEBVIEW_HISTORY_CHANGE_EVENT, readHistory);
}, []);

// <button disabled={!history.back}>…
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_HISTORY_CHANGE_EVENT } from "@domicile-desktop/sdk/webview-element";

const readHistory = () => {
  back.disabled = !view.canGoBack;
  forward.disabled = !view.canGoForward;
};

readHistory();
view.addEventListener(WEBVIEW_HISTORY_CHANGE_EVENT, readHistory);
```

<!-- /tabs -->

- **`url` vs `src`:** `src` is where you last sent the view. `url` is where
  the page is now, after links and redirects. Show `url` in the address bar.
- **`security`** is `neutral`, `secure`, `warning` or `dangerous`
  (`WEBVIEW_SECURITY_LEVELS`), from the same check as Chrome's padlock. `""`
  means unknown, not neutral. Always pair `security` with `url`, never with
  `src`, or the padlock can describe a different page.
- **`favicon`** is the best icon the page links (SVG first, then largest), as
  a PNG `data:` URL of at most 128px, since the shell may not load its address.
  It comes once the guest has read it, and is `""` for one it can't.

## Focus

A click inside the guest is invisible to your page, but its focus is not:

- The `<webview>` becomes `document.activeElement` and fires `focus` and
  `focusin`. Popover dismissal, focus traps and React `onFocus` work.
- `domicile-guest-focus` (`WEBVIEW_GUEST_FOCUS_EVENT`) also fires when the
  guest regains focus with your document. Use it to raise the window:

<!-- tab: React -->

```tsx
import { WEBVIEW_GUEST_FOCUS_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const frame = frameRef.current; // the browser window's element
  const focused = () => {
    if (frame) {
      raise(frame);
    }
  };
  frame?.addEventListener(WEBVIEW_GUEST_FOCUS_EVENT, focused);
  return () => frame?.removeEventListener(WEBVIEW_GUEST_FOCUS_EVENT, focused);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_GUEST_FOCUS_EVENT } from "@domicile-desktop/sdk/webview-element";

frame.addEventListener(WEBVIEW_GUEST_FOCUS_EVENT, () => {
  raise(frame);
});
```

<!-- /tabs -->

`frame.contains(document.activeElement)` tells you whether a browser window
(page or address bar) has focus.

## The keyboard

The compositor does not know about browser windows, so the shell moves
keyboard focus to and from them:

- **Take it:** call `domicile.windows.focusShell()` when a browser window becomes
  active.
  Otherwise the last focused client keeps receiving keys. See
  [Taking the keyboard](WRITING-A-SHELL.md#taking-the-keyboard-for-your-own-ui).
- **Give it back:** blur the focused element in the browser window when the
  user switches away. While a guest page has focus, keys never reach your
  document, so `windows.focus` cannot forward them and other windows get no keys.
- **Keep the frame:** `focus()` on the `<webview>` gives the keyboard back to
  the frame of the page that had it, such as an editor's.
- **Keep the caret:** do not focus the page if the window already has focus.
  The click that activated the window may have been in the address bar.

The guest has no built-in browser behavior:

- No Chrome shortcuts (Ctrl+R, Alt+Left, F11, Ctrl+W, …), no browser-drawn
  context menu, no swipe navigation.
- No password saving, autofill, translation or built-in passkeys. Passkeys
  come from a password manager extension.

Bind browser keys yourself:

- `domicile-guest-keydown`: a `KeyboardEvent` for each chord (Ctrl, Alt or
  Meta held) the page did not `preventDefault`. Plain keys never arrive, nor do
  the keys of an [extension's command](SHELL-EXTENSIONS.md#commands).
- `domicile-guest-keyup`: a `KeyboardEvent` for each modifier (Alt, Control,
  Meta or Shift) let go of that the page did not `preventDefault`. With
  `domicile-guest-keydown`, it tells a lone Alt tap from Alt held for a chord.
  Other keys' releases never arrive.
- `domicile-key-delivered`: a plain `Event` for each key press the page gets
  (not a modifier, a repeat or a grabbed chord). Names no key. `<app>` fires
  the same for its client.
- `domicile-zoom-in-request` / `domicile-zoom-out-request`: Ctrl+wheel. They
  zoom nothing. Call `view.setZoom(factor)` (0.25 to 5). Zoom is per host, as
  in Chrome. A page an extension set to another zoom mode keeps it:
  - `manual`, such as a PDF: the page zooms itself to `factor`, and `zoom`
    reports it.
  - `disabled`: nothing zooms, and `zoom` stays.
- `view.find(text, backward)` searches; the same text again goes to the next
  match. `view.stopFinding()` ends it. A navigation ends it too. Matches are
  counted across all frames.
- `view.print()` prints the page through the desktop's print dialog, as
  Chrome's Ctrl+Shift+P does. A page's `window.print()` uses the same dialog.
  There is no Print Preview.
- Manganese's `BrowserWindow.tsx` binds Chrome's default keys, including
  Ctrl+F, Ctrl+Shift+I and Ctrl+Shift+P. Ctrl+Shift+C starts its pick mode.

Draw the context menu yourself:

- `domicile-context-menu`: a right click the page did not `preventDefault`.
  The event carries what was under the click: `linkUrl`, `srcUrl`,
  `mediaType`, `selectionText`, `isEditable`, the `can*` edit flags,
  `canPictureInPicture` / `inPictureInPicture` for a video, and `x` / `y`
  relative to the view.
- Over a misspelled word in a field, `misspelledWord` names it and
  `spellingSuggestions` lists the dictionary's fixes, best first. Both are
  empty elsewhere. `event.replaceMisspelling(word)` puts `word` in its place;
  `event.run("add-to-dictionary")` stops it being marked. Both throw over
  anything but a misspelling. Languages come from the config's
  [`spellcheck`](SHELL-CONFIG.md#spelling).
- `event.run(action)` does what only the browser can: `copy-link-address`,
  `save-link-as`, `copy-image`, `copy-media-address`, `save-media-as`,
  `picture-in-picture` (enters, or leaves when in), the edit commands (`cut`,
  `paste`, …), `add-to-dictionary` and `inspect`. A save asks `domicile-file-chooser` where. See `WEBVIEW_CONTEXT_MENU_ACTIONS`.
- `event.extensionItems` is the items extensions add, as JSON for `appMenu`,
  and `event.runExtensionItem(id)` runs one ([Menus](SHELL-EXTENSIONS.md#menus)).
- Back, reload and "open in new window" (`browser.open`) need no menu
  action.
- `view.inspect()` opens DevTools for the page in a new browser window. It
  arrives in the next `browser.on("change")`, like any other window. DevTools draws
  its own context menus, so its window fires no `domicile-context-menu`.
- An Electron app's windows and views fire no `domicile-context-menu`
  either: their app draws their menus, as on Electron.
- Manganese's `shells/manganese/browser/src/page-menu.ts` builds Chrome's menu from the event.

Desktop chords from `bindKeys` still work while a guest has focus. They arrive
as a `keyboard.on("shortcut")` event. `domicile.keyboard.grab` grabs a chord by name without
`bindKeys` ([Keybindings](WRITING-A-SHELL.md#keybindings)).

## New windows

The browser opens a window without you for:

- a `target="_blank"` link, `window.open` or a middle click
- `domicile open <url>`, which `BROWSER` (`domicile-open-url`) and
  `xdg-open` run inside a desktop
- `domicile open --app <url>`, which lists the window with `isApp`, and
  `appId` from `--id`. Draw it
  without an address bar, and with a read-only one while its page is off the
  origin it opened at ([WEB-APPS.md](architecture/WEB-APPS.md)). The bar is
  the shell's to draw: manganese's `address-bar` command shows it on such a
  window, or hides it on a browser window.
- an extension's `tabs.create` or `windows.create`
- DevTools, from `view.inspect()` or a context menu's `inspect`

The window arrives in the next `browser.on("change")`. You decide where it goes.

A page's new window is the window it asked for: `window.open` returns it, and
the opener, the window name and a form's POST body are kept. It is listed once
the page shows it, at the address it opens. A middle click opens the link with
no opener, as in Chrome.

The new window's `opener` is the `id` of the browser window whose page opened
it, so you can open it from there, or `undefined` for a window nothing opened
and one a plain `<webview>`'s page opened.

A window an agent opened (`domicile open --agent`) lists its seat as `agent`,
such as `agent-3`. Open it without taking the user's focus: the agent's own
keyboard goes in it, and the desk's seats say it holds it
([AGENT-SEATS.md](architecture/AGENT-SEATS.md)).

## Views

An Electron app's window can be made of several pages: its own, and views
(`WebContentsView`) the app places over it. Claude Desktop's window is a
title bar page with the whole chat in a view under it.

- **Views are listed apart, in `domicile.browser.views`**, bottom first,
  each with `parent` set to its window's `id`. `domicile.browser.windows`
  holds no views, so your window list, task switcher and tiling never see
  one. A view is listed only while a window holds it.
- **Draw it with `<webview window>`** as any window, inside or over its
  window. Its app asks for it at `x`, `y`, `width` and `height`, in CSS pixels
  from the top left of the window's page. Honor that and the app looks as it
  does elsewhere, or lay views out your own way, such as in tabs.
- **A view's page can go [fullscreen](#fullscreen)** too, such as a video in an
  app's `<webview>`. The app doesn't resize the view for it: fill the screen
  with the window, and the window with the view.
- **`isHidden`:** the app hid the view. Keep it laid out, out of sight, as
  a page draws only while laid out.
- The app hears the size you give each page, its window's and its views', and
  lays itself out again, so a view you draw at another size still fits.
- **Focus:** when a window becomes active again, focus the page or view that
  had focus last, as Electron does. Claude Desktop's prompt is in a view. A
  view the app focuses (`webContents.focus()`) fires
  `WEBVIEW_FOCUS_REQUEST_EVENT` on its own `<webview>`, which bubbles. Move
  the keyboard into that view, but don't raise its window for it: an app may
  ask just after the user left the window, and would take it back.
- Manganese draws each view where its app asks
  (`shells/manganese/browser/src/PageViews.tsx`).

```js
for (const view of domicile.browser.views ?? []) {
  const element = drawn.get(view.id);
  element.style.left = `${view.x}px`;
  element.style.top = `${view.y}px`;
  element.style.width = `${view.width}px`;
  element.style.height = `${view.height}px`;
  element.style.visibility = view.isHidden ? "hidden" : "visible";
}
```

See "Windows" in [ELECTRON-APPS.md](architecture/ELECTRON-APPS.md).

## Menu bars

An Electron app window can have a menu bar (File, Edit, View, ...), which
the shell draws under the window's tab.

- **`menu`** is the menu's entries as JSON, or `undefined` for none. Each
  entry has an `id` (a whole number from 1), a `type` (`normal`,
  `separator`, `submenu`, `checkbox` or `radio`), a `label` with Electron's
  `&` mnemonics (`&File`; `&&` is an ampersand), `enabled`, `visible` and
  `checked`, and maybe an `accelerator` as the app wrote it
  (`CmdOrCtrl+Shift+N`), an `icon` (a PNG `data:` URL) and a `submenu` of
  entries.
- **`menuBarVisible`** says whether the bar shows. With **`menuBarAutoHide`**,
  as Electron's `autoHideMenuBar`, it shows after Alt is tapped, and hides
  again after a click or Escape. An Alt tap over the window is an Alt
  `domicile-guest-keydown` then an Alt `domicile-guest-keyup` with no other
  chord between.
- **Click an entry** with `domicile.browser.clickMenu(id, entry.id)`.
  The app runs it: a checkbox or radio changes, and the next list shows it.
- **Accelerators** run the entry, as Electron's menus do: match each
  `domicile-guest-keydown` against them. The page gets the key first, so a
  page that takes the chord keeps it.

`@domicile-desktop/sdk/app-menu` reads the menu: `appMenu(window.menu)` gives
its entries with mnemonics found, hidden ones left out and accelerators
parsed (with a `label` such as `Ctrl+Shift+N` to show). `acceleratedBy` finds
the entry a `domicile-guest-keydown` runs, and `openedByMnemonic` the menu Alt
and a letter open. Give `acceleratedBy` the entries
`@domicile-desktop/sdk/app-menu-shortcuts` reads: a hidden entry's accelerator
runs it too, as in Electron.

<!-- tab: React -->

```tsx
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import { acceleratedBy, appMenu } from "@domicile-desktop/sdk/app-menu";
import { appMenuShortcuts } from "@domicile-desktop/sdk/app-menu-shortcuts";
import { type RefObject, useEffect, useMemo } from "react";

const AppMenu = ({
  id,
  menu,
  view,
}: {
  id: string;
  menu: string;
  view: RefObject<HTMLElement | null>;
}) => {
  const { browser } = useDomicile();
  const entries = useMemo(() => appMenu(menu), [menu]);
  const shortcuts = useMemo(() => appMenuShortcuts(menu), [menu]);
  useEffect(() => {
    const element = view.current;
    const run = (event: KeyboardEvent) => {
      const entry = acceleratedBy(shortcuts, event);
      if (entry !== undefined) {
        browser.clickMenu(id, entry.id);
      }
    };
    element?.addEventListener("domicile-guest-keydown", run);
    return () => element?.removeEventListener("domicile-guest-keydown", run);
  }, [browser, id, shortcuts, view]);
  return (
    <MenuBar
      entries={entries}
      onChoose={(entry) => browser.clickMenu(id, entry.id)}
    />
  );
};
```

<!-- tab: JavaScript -->

```js
import { acceleratedBy, appMenu } from "@domicile-desktop/sdk/app-menu";
import { appMenuShortcuts } from "@domicile-desktop/sdk/app-menu-shortcuts";

for (const window of domicile.browser.windows ?? []) {
  if (window.menu !== undefined && window.menuBarVisible) {
    const entries = appMenu(window.menu);
    const shortcuts = appMenuShortcuts(window.menu);
    drawMenuBar(window.id, entries, (entry) => {
      domicile.browser.clickMenu(window.id, entry.id);
    });
    viewOf(window.id).addEventListener("domicile-guest-keydown", (event) => {
      const entry = acceleratedBy(shortcuts, event);
      if (entry !== undefined) {
        domicile.browser.clickMenu(window.id, entry.id);
      }
    });
  }
}
```

<!-- /tabs -->

In the React sample, `MenuBar` is a component of your own. Manganese builds it
from the component library's `MenuBar`, which takes a `label` and a
`MenuBar.Menu` for each menu
([`AppMenuBar.tsx`](/shells/manganese/browser/src/AppMenuBar.tsx)).

An app can also pop a menu up (`Menu.popup`), as Claude's menu button does:

- **`popupMenu`** is the menu as JSON, `{menu, x, y}`, or `undefined` for
  none: `menu` holds entries as `menu` does, and `x` and `y` are where it
  goes, in CSS pixels from the window's page's top left.
- **Answer it** with `domicile.browser.answerPopupMenu(id, entry.id)` for
  the entry chosen, or `0` when it is put away with none. The app runs the
  entry, and the next list has no `popupMenu`.

`appPopupMenu(window.popupMenu)` in `@domicile-desktop/sdk/app-menu` reads it
as `{entries, at}`. Manganese draws it with the component library's
`ContextMenu`.

See "Desktop pieces" in [ELECTRON-APPS.md](architecture/ELECTRON-APPS.md).

## Message boxes

An Electron app window can ask a message box ("Quit Claude?"), which the
shell draws over the window's page, as it draws a page's
[dialogs](#dialogs).

- **`messageBox`** is the box the window shows as JSON, or `undefined` for
  none: its `id` (a number no other box of the window has), `type` (`none`, `info`, `error`, `question` or `warning`),
  `title`, `message`, `detail`, `buttons` (labels, in the app's order),
  `defaultId` (the button Enter presses, or -1 for none), `cancelId` (the
  button Escape presses), `checkboxLabel` (empty for no checkbox) and
  `checkboxChecked`.
- **Answer it** with `domicile.browser.answerMessageBox(id, button,
  checkboxChecked, box)`, `button` an index into `buttons` and `box` the box's
  `id`. The app hears the answer, and the window lists its next box, if it
  asked another. An answer to a box the window no longer shows does nothing, so
  a double click can't answer the next one. Without `box`, the answer is to
  whichever box shows.
- A window that closes under a box answers it with `cancelId`.
- **`@domicile-desktop/sdk/message-box`**'s `messageBox` reads the JSON into
  what to draw, with no default or checkbox as `undefined`.

```js
for (const window of domicile.browser.windows ?? []) {
  if (window.messageBox !== undefined) {
    const box = JSON.parse(window.messageBox);
    drawMessageBox(window.id, box, (button, checked) => {
      domicile.browser.answerMessageBox(window.id, button, checked, box.id);
    });
  }
}
```

## Fullscreen

A page's `requestFullscreen()`, such as a video's fullscreen button, makes it
fullscreen at once:

- The page fills the `<webview>`'s box. Grow the view to fill the screen.
- `pageFullscreen` turns true and `domicile-page-fullscreen-change` fires.
- Escape in the page ends it, before the page sees the key.
- `view.exitPageFullscreen()` ends it, such as when the user takes the window
  out of fullscreen.
- Only the window with the shell's keyboard focus may go fullscreen. An
  agent's press in a window the user is not in is refused.

Manganese fills the screen with the window while its page is fullscreen
(`usePageFullscreen`).

An Electron app can ask for its window's state too (`win.maximize`,
`minimize`, `setFullScreen`). The shell decides:

- **`wantsMaximized`**, **`wantsMinimized`** and **`wantsFullscreen`** are
  what the app asks; each is false for any other window, and `change` fires
  when one changes.
- **Report what you made the window** with
  `domicile.browser.setWindowState(id, {maximized, minimized, fullscreen})`,
  whether or not the app asked, such as when the user takes it out of
  fullscreen. The app hears each change, and reads `isMaximized()` and the
  rest from it. Reporting the same state again is fine: the app hears only
  changes. Any other window ignores it.

Manganese fills the screen with a window whose app wants fullscreen, as for a
fullscreen page, and reports whether the window fills its screen. Its windows
tile, so it reports none maximized or minimized (`useAppWindowState`).

## An Electron app's looks and input

An Electron app can ask the desktop for the user's attention, let the pointer
through its window, or shape it. Each is listed with the window, `change`
fires when one changes, and each is false or `undefined` for any other window:

- **`urgent`** (`win.flashFrame`): the app asks for the user's attention.
  The app stops asking once the window has the keyboard. Show it as sway
  does an urgent window.
- **`ignoresPointer`** (`win.setIgnoreMouseEvents`): the window's page takes
  no clicks, and the pointer goes through to whatever the shell draws under
  it.
- **`shape`** (`win.setShape`): JSON, a list of `{x, y, width, height}` in
  CSS pixels from the page's top left. Draw the page and pass it clicks only
  within them. An app that sets an empty shape has none again.

Manganese draws an urgent window's edge in the warning color, puts a bell on
its hidden tab and a dot on its workspace, and does the same for a page that
waits on an `alert()` in a window without the keyboard. It makes the whole
window `pointer-events: none` while it ignores the pointer, and clips its
page to its shape with `clip-path` (`useAppWindowLooks`).

## Picture-in-picture video

A page's `requestPictureInPicture()`, its video controls' button, or the
context menu's `picture-in-picture` lists the video in
`domicile.pictureInPicture.videos`; `change` fires as videos come and go, play
and pause. Each has the browser window it plays in (`window`), its
own size, which controls the site offers, and its length and position.

Show one with `<app picture-in-picture="id">`: the element draws the page's
own video, stretched to its box. It fires `PICTURE_IN_PICTURE_SHOWN_EVENT`
(`@domicile-desktop/sdk/desktop/picture-in-picture`) once it embeds the
video's first surface: show the element, or start its motion, from there
rather than over an empty box. It keeps its last frame after the video leaves
picture-in-picture, for a fade. Tell the page how big it is shown with
`pictureInPicture.resize(id, width, height)`, move it with
`pictureInPicture.seek(id, seconds)`, and act on it with
`pictureInPicture.act(id, action)`:

- `"play"`, `"pause"`, `"previous-track"` and `"next-track"`, as the video's
  controls do.
- `"back-to-page"` ends picture-in-picture, leaves the video playing in its
  page and asks for its window in front (`WEBVIEW_FOCUS_REQUEST_EVENT` on
  its `<webview>`).
- `"close"` ends it and pauses the video.

A video's `width` and `height` are 0 until its page says them; keep its box
in the shape it has now.

Manganese floats each video over every window, in the bottom-right corner of
its window's screen, with its controls and progress bar under the pointer. It
grows out of its place in the page once drawn; "Back to tab" and close
shrink it back in before acting, and it fades there once the page has the
video again.

## Crashed pages

A page whose renderer dies (a crash, a kill, out of memory) stays in its view
until you reload it:

<!-- tab: React -->

```tsx
import { WEBVIEW_RENDER_PROCESS_CHANGE_EVENT } from "@domicile-desktop/sdk/webview-element";

const [gone, setGone] = useState("");

useEffect(() => {
  const view = viewRef.current; // the <webview>
  const readGone = () => setGone(view?.renderProcessGone ?? "");
  readGone();
  view?.addEventListener(WEBVIEW_RENDER_PROCESS_CHANGE_EVENT, readGone);
  return () =>
    view?.removeEventListener(WEBVIEW_RENDER_PROCESS_CHANGE_EVENT, readGone);
}, []);

// gone === "" ? null : (
//   <Card reason={gone} onRetry={() => viewRef.current?.reload()} />
// )
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_RENDER_PROCESS_CHANGE_EVENT } from "@domicile-desktop/sdk/webview-element";

const showCard = () => {
  card.hidden = view.renderProcessGone === "";
  reason.textContent = view.renderProcessGone;
};
showCard();
view.addEventListener(WEBVIEW_RENDER_PROCESS_CHANGE_EVENT, showCard);
retry.addEventListener("click", () => view.reload());
```

<!-- /tabs -->

- **`renderProcessGone`** is `crashed`, `killed`, `oom`, `abnormal-exit`,
  `clean-exit`, `launch-failed` or `memory-eviction`
  (`WEBVIEW_RENDER_PROCESS_GONE_REASONS`), and `""` while the page runs.
- **`renderProcessExitCode`** is Chromium's code for the process: its wait
  status, or the browser's own code when it ended the process. 0 while it
  runs. Log it; branch on `renderProcessGone`.
- **The view draws nothing** while the page is gone, so your card can sit over
  it or under it. Chromium's sad frame is not drawn.
- **`reload()` or a new `src`** starts a new renderer. The property returns to
  `""` and the event fires again.
- A browser window keeps its state across `domicile load-shell`, so a new
  shell reads `renderProcessGone` on mount.

## Close requests

`window.close()` in a browser window's page, or an extension's
`chrome.tabs.remove`, closes the window. It leaves the next `browser.on("change")`.
`window.close()` works only when the page's history has a single entry.

`browser.close(id)` runs the page's `beforeunload` first, as closing a
Chrome tab does:

- A page with no `beforeunload` handler closes at once.
- A handler that asks to stay fires a `beforeunload` dialog
  ([Dialogs](#dialogs)). Leave (`accept()`) closes the window; Cancel
  (`dismiss()`) keeps it, and it stays in the list.
- Calling `browser.close(id)` again while a `beforeunload` dialog is open does
  nothing: the window waits for the answer.
- Chrome lets a page ask only after the user has interacted with it.

In a view of your own (a `<webview src>` with no `window`), the element fires
`domicile-close` and nothing closes until you remove it:

<!-- tab: React -->

```tsx
import { WEBVIEW_CLOSE_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const popupView = popupViewRef.current; // your own <webview src>
  const closed = () => {
    setPopupOpen(false); // unmounts the view
  };
  popupView?.addEventListener(WEBVIEW_CLOSE_EVENT, closed);
  return () => popupView?.removeEventListener(WEBVIEW_CLOSE_EVENT, closed);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_CLOSE_EVENT } from "@domicile-desktop/sdk/webview-element";

popupView.addEventListener(WEBVIEW_CLOSE_EVENT, () => {
  popupView.remove();
});
```

<!-- /tabs -->

## File pickers

`<input type="file">`, downloads, `showSaveFilePicker()` and the PDF viewer's
save all fire `domicile-file-chooser`. The browser shows no dialog; you draw
the picker. A dialog from the shell's own page asks the desktop's
FileChooser portal instead, as an application's does
([PORTALS.md](PORTALS.md)). A folder dropped on a page's `webkitdirectory`
input uploads its files, with no picker. A chooser an agent's press or key
opened never reaches the shell: the agent answers it
([AGENT-SEATS.md](/docs/architecture/AGENT-SEATS.md#file-choosers)).

<!-- tab: React -->

```tsx
import { WEBVIEW_FILE_CHOOSER_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const frame = frameRef.current; // the browser window's element
  const choosing = (event: DomicileFileChooserEvent) => {
    event.preventDefault(); // claim it
    showPicker(event.mode, event.accept, event.suggestedName).then(
      (paths) => event.choose(paths),
      () => event.cancel(),
    );
  };
  frame?.addEventListener(WEBVIEW_FILE_CHOOSER_EVENT, choosing);
  return () => frame?.removeEventListener(WEBVIEW_FILE_CHOOSER_EVENT, choosing);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_FILE_CHOOSER_EVENT } from "@domicile-desktop/sdk/webview-element";

frame.addEventListener(WEBVIEW_FILE_CHOOSER_EVENT, (event) => {
  event.preventDefault(); // claim it
  showPicker(event.mode, event.accept, event.suggestedName).then(
    (paths) => event.choose(paths),
    () => event.cancel(),
  );
});
```

<!-- /tabs -->

- **`preventDefault()`:** claims it. Unclaimed choosers are canceled when
  dispatch returns.
- **`event.home`** is the absolute home directory.
- **`event.currentFolder`** is the absolute folder to start in, or `""` for
  the home. A download starts in the download folder (`XDG_DOWNLOAD_DIR`).
- **Listing directories:** `domicile.files.readDir` and `files.stat`
  ([SHELL-SYSTEM-ACCESS.md](/docs/SHELL-SYSTEM-ACCESS.md)).
  They are refused while the desktop is locked.
- **Paths** are absolute or relative to home (`""` is home). `..` throws a
  `TypeError`.
- **`mode`** is `open`, `open-multiple`, `open-folder` or `save`. `accept`
  lists extensions without the dot (empty means any). `suggestedName` is for
  saves.
- **Downloads:** every download asks, in `save` mode, except an
  extension's with `saveAs: false`, which saves to the download folder.
  Canceling saves nothing. The download is then listed in `domicile.downloads`; see
  [Downloads](#downloads).
- **A ready-made picker:** `@domicile-desktop/sdk-component-library/FilePicker`
  takes a `FileRequest`. Manganese builds one from the event in
  `shells/manganese/browser/src/file-request.ts`. It asks before a save
  replaces a file.

## Downloads

`domicile.downloads` lists the desk's downloads, oldest first: every download
a browser window's page started while the engine runs. A download stays listed
after its window closes. The list is the engine's, so every shell document
sees the same one.

- **Listed** once the shell picks where it goes. A download canceled in the
  picker is never listed.
- **An unencrypted download** asks as a `domicile-prompt`, `file-insecure`,
  once it has a place to go. It finishes when accepted, and is canceled when
  dismissed or unanswered.
- **Each download:** `id`, `state` (a `DownloadState` from
  `@domicile-desktop/sdk/desktop/downloads`: `InProgress`, `Complete` or
  `Failed`),
  `path`, `receivedBytes`, `totalBytes` (0 when the server sent no size),
  `window` (the browser window that started it, or `undefined`) and `page`.
- **`cancel(id)`** stops a download in progress; it leaves the list.
- **`remove(id)`** and **`clear()`** take finished and failed downloads off
  the list. The files stay.
- A finished download leaves the list once nothing is at its path: its file
  was moved, renamed or deleted. The engine watches the path with inotify.
- **`on("change")`** fires on every change, including progress.
- Downloads from an earlier run of the engine are not listed.

Manganese draws the list as a bar item: `@domicile-desktop/manganese-bar-module-downloads`.

## Permissions

The browser draws no permission prompt. A site asking for a permission it has
no stored choice for fires `domicile-permission-request`:

<!-- tab: React -->

```tsx
import { WEBVIEW_PERMISSION_REQUEST_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const frame = frameRef.current; // the browser window's element
  const asked = (event: DomicilePermissionRequestEvent) => {
    event.preventDefault(); // claim it
    ask(event.origin, event.permissions).then(
      (allowed) => (allowed ? event.allow() : event.deny()),
      () => event.dismiss(),
    );
  };
  frame?.addEventListener(WEBVIEW_PERMISSION_REQUEST_EVENT, asked);
  return () => frame?.removeEventListener(WEBVIEW_PERMISSION_REQUEST_EVENT, asked);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_PERMISSION_REQUEST_EVENT } from "@domicile-desktop/sdk/webview-element";

frame.addEventListener(WEBVIEW_PERMISSION_REQUEST_EVENT, (event) => {
  event.preventDefault(); // claim it
  ask(event.origin, event.permissions).then(
    (allowed) => (allowed ? event.allow() : event.deny()),
    () => event.dismiss(),
  );
});
```

<!-- /tabs -->

- **`preventDefault()`:** claims it. Unclaimed requests are ignored: the page
  gets nothing and nothing is stored.
- **Answers:** `allow()` and `deny()` store the choice for the site.
  `dismiss()` stores nothing; Chrome blocks a site for a while after several.
- **One at a time.** Camera and microphone may come together.
- **`domicile-permission-request-withdrawn`:** the browser dropped the request,
  for example on navigation. Stop showing it.
- **Permissions:** `camera`, `microphone`, `location`, `notifications`,
  `clipboard`, `midi`, `window-management`, `local-fonts`, `idle-detection`
  and `automatic-downloads` (`WEBVIEW_PERMISSIONS`). A request for anything
  else is ignored.
- **Hidden windows wait.** A request is asked when its window is shown.
- **Site settings:** `view.sitePermissions()` maps each permission to `ask`,
  `allow` or `block` for the page's site, `{}` for a page that is not `http`,
  `https` or `chrome-extension`. An extension's pages share one origin, so a
  choice made in a browser window holds in its action popup. `view.setSitePermission(permission, setting)` stores one, and
  lets a site ask again that Chrome blocked for unanswered requests.
  `domicile-site-permissions-change` signals a change.
- **Camera and microphone device:** `view.mediaDevices()` resolves with
  `{cameras, microphones}`, each `{id, name}`, most preferred first. A page
  that names no device gets the first. `view.setMediaDevice(kind, id)` puts
  one first, for `kind` `camera` or `microphone`; it rejects with
  `NotFoundError` for an id no connected device has. The preference is the
  profile's, not the site's, and there is no change event, so list again
  when showing it.
- **Notifications** default to `ask`, like the rest
  ([NOTIFICATIONS.md](/docs/architecture/NOTIFICATIONS.md)).
- **Screen capture** (`getDisplayMedia`) asks no site permission. The
  desktop's ScreenCast portal asks, in the shell's picker
  ([PORTALS.md](PORTALS.md)). The page gets the window, browser window,
  monitor or region picked, with the pointer. Asking for `audio` gets the
  source's sound: a window's app's, or every app's for a monitor or region.
  A browser window is captured as a tab: its page alone, its sound,
  `cropTo()` and its capture handle. `preferCurrentTab` opens the same
  picker, where the page's own browser window is listed with the rest.
  A `getUserMedia()` with `chromeMediaSource: "desktop"`, as Electron apps
  capture a `desktopCapturer` source, opens it too, whatever source it
  names. Only an Electron app's page may ask that way, or a page whose
  extension had the user pick a source (`chrome.desktopCapture`), as in
  Chrome.
  - The promise waits for the pick. Canceling the picker rejects it with
    `NotAllowedError`.
  - The pick opens two portal sessions: the picker's, then the capture's,
    which restores the pick from its token without asking again.
  - `displaySurface` is `window` for a window, `browser` for a browser
    window, and `monitor` for a monitor or region.

Manganese draws both in the address bar's site permissions panel
(`shells/manganese/browser/src/SitePermissions.tsx`). A window with no address
bar, such as an app's, an extension's popup or a fullscreen page's, asks over
the page instead.

## Ads and trackers

The engine blocks ads and trackers in every website's page, in its profile's
mode ([AD-BLOCKING.md](architecture/AD-BLOCKING.md)). A view tells the shell
enough to draw a shield like Brave's, and turns blocking off for a page's site
or its window:

- `view.privacySite`: the site a setting is kept for, the page's registrable
  domain such as `nytimes.com`, or its host when it has none. `""` for a page
  that isn't `http` or `https`, which is never blocked.
- `view.blockAdsAndTrackers`: `standard`, `strict` or `off`
  (`WEBVIEW_AD_BLOCKING_MODES`).
- `view.blockAdsAndTrackersSetFor`: `profile` (the config's), `site` or
  `window`.
- `view.blockedCount`: requests blocked since the page loaded.
- `view.setBlockAdsAndTrackers(mode, scope)` sets the mode for the site, kept
  in the profile (`"site"`), or for this window until it closes
  (`"window"`), over the site's. `null` goes back to the site's or the
  profile's. It applies from the next request, so reload the page to see it.
  A private profile's sites are kept until its last page closes.

Each protection beside it works the same way, by name
(`WEBVIEW_PRIVACY_PROTECTIONS`): `blockPopups`, `hideDeviceDetails`,
`removeTrackingFromLinks` and `hideCookieBanners`, the profile's
`block_popups`, `hide_device_details`, `remove_tracking_from_links` and
`hide_cookie_banners`.

- `view.privacyProtections()`: each protection's name and `on` or `off`. Every
  protection is `off` where the mode is `off`.
- `view.privacyProtectionsSetFor()`: where each came from, `profile`, `site` or
  `window`, the mode aside.
- `view.setPrivacyProtection(name, on, scope)` turns one on (`true`) or off
  (`false`) for the site or the window, as `setBlockAdsAndTrackers` does, and
  `null` goes back to the site's or the profile's. It applies from the next
  load, but `blockPopups` from the next window the page opens.

Where popups are blocked, the view lists what it stopped, so a shell can show
a chip like Chrome's blocked popup icon:

- `view.blockedPopups()`: each popup stopped since the page loaded, oldest
  first, at most twenty, as `{id, url, reason}`. `reason`
  (`WEBVIEW_POPUP_BLOCK_REASONS`) is `noClick` (opened without a click),
  `adPopup` (the lists' `$popup` rules name it), `popunder` (the page tried
  to leave for an ad the lists' `$popunder` rules name) or `tabUnder` (the
  page tried to leave for another site, unseen, right after opening a
  window).
- `view.openBlockedPopup(id)` opens one after all and takes it off the list:
  a new browser window with no opener, or for `popunder` and `tabUnder` the
  page going where it tried to.

Allowing only `noClick` ones for the site, with
`setPrivacyProtection("blockPopups", false, "site")`, is enough: the lists'
rules apply wherever ad blocking is on.

The user can hide a part of a site for good, as uBlock Origin's element picker
does:

- `view.hideElement(selector, name)` hides what the CSS selector matches on
  every page of the site, at once and from each page's first style. It is
  kept in the profile, `name` being what to list it as. A selector that
  doesn't parse, or has a brace not written as `\7b ` or `\7d `, throws.
- `view.hiddenElements()`: each selector hidden on the site, mapped to its
  name. Where the mode is `off` they are listed but shown.
- `view.showElement(selector)` shows it again.

`domicile-site-privacy-change` signals a change to any of them, the count at
most every quarter second.

## Devices

The browser draws no device chooser. A page asking for a device through
WebHID, WebUSB or Web Serial, such as a hardware wallet, fires
`domicile-device-request`:

<!-- tab: React -->

```tsx
import { WEBVIEW_DEVICE_REQUEST_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const frame = frameRef.current; // the browser window's element
  const asked = (event: DomicileDeviceRequestEvent) => {
    event.preventDefault(); // claim it
    pick(event.title, () => event.devices()).then(
      (id) => event.choose([id]),
      () => event.cancel(),
    );
  };
  frame?.addEventListener(WEBVIEW_DEVICE_REQUEST_EVENT, asked);
  return () => frame?.removeEventListener(WEBVIEW_DEVICE_REQUEST_EVENT, asked);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_DEVICE_REQUEST_EVENT } from "@domicile-desktop/sdk/webview-element";

frame.addEventListener(WEBVIEW_DEVICE_REQUEST_EVENT, (event) => {
  event.preventDefault(); // claim it
  pick(event.title, () => event.devices()).then(
    (id) => event.choose([id]),
    () => event.cancel(),
  );
});
```

<!-- /tabs -->

- **`preventDefault()`:** claims it. Unclaimed requests are canceled: the page
  gets no device.
- **`title`:** Chrome's question, naming the site and the kind of device.
- **`devices()`:** `{ id, name }` for each device on offer. Empty while
  `listed` is false, before the browser has listed them.
  `domicile-device-request-change` fires when they change, including as
  devices are plugged in or removed.
- **Answers:** `choose(ids)` grants the site those devices; `cancel()` grants
  none. A device unplugged after it was offered is dropped from the answer.
- **One at a time.** `multiple` is false for every chooser Chrome has.
- **`domicile-device-request-withdrawn`:** the browser dropped the request,
  for example on navigation. Stop showing it.

Manganese draws it over the page (`shells/manganese/page-requests/src/DeviceAsk.tsx`),
and above an extension's popup. It takes the keyboard with no button selected,
and Escape cancels.

## Dialogs

The browser draws no dialog. A page's `alert()`, `confirm()` or `prompt()`,
or a `beforeunload` handler that asks to stay, pauses it and fires
`domicile-dialog`:

<!-- tab: React -->

```tsx
import { WEBVIEW_DIALOG_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const frame = frameRef.current; // the browser window's element
  const asked = (event: DomicileDialogEvent) => {
    event.preventDefault(); // claim it
    show(event.dialogType, event.message, event.defaultValue).then(
      (value) => event.accept(value),
      () => event.dismiss(),
    );
  };
  frame?.addEventListener(WEBVIEW_DIALOG_EVENT, asked);
  return () => frame?.removeEventListener(WEBVIEW_DIALOG_EVENT, asked);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_DIALOG_EVENT } from "@domicile-desktop/sdk/webview-element";

frame.addEventListener(WEBVIEW_DIALOG_EVENT, (event) => {
  event.preventDefault(); // claim it
  show(event.dialogType, event.message, event.defaultValue).then(
    (value) => event.accept(value),
    () => event.dismiss(),
  );
});
```

<!-- /tabs -->

- **`preventDefault()`:** claims it. Unclaimed dialogs are dismissed:
  `confirm()` returns false and `prompt()` null. An unclaimed `beforeunload`
  leaves.
- **`dialogType`:** `alert`, `confirm`, `prompt` or `beforeunload`
  (`WEBVIEW_DIALOG_TYPES`).
- **`origin`:** the calling frame's site, or `null` for one with none.
- **Answers:** `accept(value)` is OK, and `value` is what `prompt()` returns.
  `dismiss()` is Cancel.
- **`beforeunload`:** the page is closing, navigating or reloading, and asked
  to stay. `message` is empty: draw Chrome's "Leave site?". `accept()` leaves;
  `dismiss()` stays. See [Close requests](#close-requests).
- **One at a time.** A second dialog while one is open is dismissed.
- **`domicile-dialog-withdrawn`:** the browser dropped the dialog, for example
  on navigation. Stop showing it.

Manganese draws it over the page it pauses
(`shells/manganese/page-requests/src/PageDialog.tsx`), and over an extension's popup.

## Links for applications

A link for an application, such as `zoommtg:`, fires
`domicile-external-app` instead of Chrome's "Open xdg-open?" dialog:

<!-- tab: React -->

```tsx
import { WEBVIEW_EXTERNAL_APP_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const frame = frameRef.current; // the browser window's element
  const asked = (event: DomicileExternalAppEvent) => {
    event.preventDefault(); // claim it
    ask(event.url, event.origin, event.mayRemember).then(
      (remember) => event.open(remember),
      () => event.dismiss(),
    );
  };
  frame?.addEventListener(WEBVIEW_EXTERNAL_APP_EVENT, asked);
  return () => frame?.removeEventListener(WEBVIEW_EXTERNAL_APP_EVENT, asked);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_EXTERNAL_APP_EVENT } from "@domicile-desktop/sdk/webview-element";

frame.addEventListener(WEBVIEW_EXTERNAL_APP_EVENT, (event) => {
  event.preventDefault(); // claim it
  ask(event.url, event.origin, event.mayRemember).then(
    (remember) => event.open(remember),
    () => event.dismiss(),
  );
});
```

<!-- /tabs -->

- **`preventDefault()`:** claims it. Unclaimed, nothing opens.
- **`url`:** the link. **`origin`:** the site that opened it, or `""`.
- **`open(remember)`:** launches the scheme's default application. With
  `remember` and `mayRemember` (secure sites only), the site opens these links
  without asking from then on.
- **Not fired** for a blocked scheme or a site already remembered, or for
  `mailto:`, which Chrome opens without asking through `xdg-email`. A shell
  that claims `mailto:` gets it from `domicile.shell.links`
  ([Links](WRITING-A-SHELL.md#links)).
- **One at a time.** A newer one replaces the open one, which opens nothing
  and fires `domicile-external-app-withdrawn`.

Manganese asks over the page, naming the application from its desktop entry
(`shells/manganese/page-requests/src/ExternalAppAsk.tsx`).

## Sign-ins

A site or proxy that asks for a user name and password (HTTP authentication)
fires `domicile-sign-in` instead of Chrome's "Sign in" dialog:

<!-- tab: React -->

```tsx
import { WEBVIEW_SIGN_IN_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const frame = frameRef.current; // the browser window's element
  const asked = (event: DomicileSignInEvent) => {
    event.preventDefault(); // claim it
    ask(event.url, event.proxy, event.secure).then(
      ({ username, password }) => event.signIn(username, password),
      () => event.dismiss(),
    );
  };
  frame?.addEventListener(WEBVIEW_SIGN_IN_EVENT, asked);
  return () => frame?.removeEventListener(WEBVIEW_SIGN_IN_EVENT, asked);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_SIGN_IN_EVENT } from "@domicile-desktop/sdk/webview-element";

frame.addEventListener(WEBVIEW_SIGN_IN_EVENT, (event) => {
  event.preventDefault(); // claim it
  ask(event.url, event.proxy, event.secure).then(
    ({ username, password }) => event.signIn(username, password),
    () => event.dismiss(),
  );
});
```

<!-- /tabs -->

- **`preventDefault()`:** claims it. Unclaimed, it is canceled and the page
  shows the site's refusal.
- **`url`:** the server or proxy that asked. **`proxy`:** whether a proxy
  asked. **`secure`:** false when the password would cross the network
  unencrypted. **`realm`:** the server's own text; Chrome does not show it.
- **One at a time.** A newer one replaces the open one, which is canceled
  and fires `domicile-sign-in-withdrawn`, as does one the browser drops.
- A sign-in also answers other requests for the same realm.

Manganese asks over the page (`shells/manganese/page-requests/src/SignInAsk.tsx`).

## Other prompts

Questions Chrome would ask with dialogs of its own fire `domicile-prompt`:
letting a site view or edit a file or folder, saving a download that came
unencrypted, picking a certificate to sign in with, pairing a Bluetooth
device, adding an extension or granting it permissions, sending a form again
on reload, and ending a page that stopped responding.

<!-- tab: React -->

```tsx
import { WEBVIEW_PROMPT_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const frame = frameRef.current; // the browser window's element
  const asked = (event: DomicilePromptEvent) => {
    event.preventDefault(); // claim it
    ask(event.kind, event.origin, event.subject, event.details).then(
      ({ choice, text }) => event.accept(choice, text),
      () => event.dismiss(),
    );
  };
  frame?.addEventListener(WEBVIEW_PROMPT_EVENT, asked);
  return () => frame?.removeEventListener(WEBVIEW_PROMPT_EVENT, asked);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_PROMPT_EVENT } from "@domicile-desktop/sdk/webview-element";

frame.addEventListener(WEBVIEW_PROMPT_EVENT, (event) => {
  event.preventDefault(); // claim it
  ask(event.kind, event.origin, event.subject, event.details).then(
    ({ choice, text }) => event.accept(choice, text),
    () => event.dismiss(),
  );
});
```

<!-- /tabs -->

- **`preventDefault()`:** claims it. Unclaimed, it is answered no.
- **`kind`:** what is asked; `WEBVIEW_PROMPT_KINDS` lists them and what each
  reads. **`origin`:** the site that asked. **`subject`:** the file's,
  device's or extension's name, or the page's title. **`details`:** a file's full path, the
  certificates (`"name\nissuer"`), or an extension's permissions. **`pin`:**
  the PIN a Bluetooth device shows.
- **`accept(choice, text)`:** yes. `choice` is the picked certificate;
  `text` the typed Bluetooth PIN. **`dismiss()`:** no. For a certificate, no
  continues without one.
- **One at a time.** A newer one replaces the open one, which is answered no
  and fires `domicile-prompt-withdrawn`, as does one the browser drops. An
  `unresponsive` prompt is withdrawn when the page responds again.

Manganese asks over the page (`shells/manganese/page-requests/src/PromptAsk.tsx`).

## Pickers

A color input, a date or time input, or a text input's `<datalist>` fires
`domicile-picker` instead of opening a picker Chrome draws.

<!-- tab: React -->

```tsx
import { WEBVIEW_PICKER_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const frame = frameRef.current; // the browser window's element
  const opened = (event: DomicilePickerEvent) => {
    event.preventDefault(); // claim it
    pick(event.kind, event.value, event.options, {
      x: event.anchorX,
      y: event.anchorY + event.anchorHeight,
    }).then(
      (value) => event.choose(value),
      () => event.cancel(),
    );
  };
  frame?.addEventListener(WEBVIEW_PICKER_EVENT, opened);
  return () => frame?.removeEventListener(WEBVIEW_PICKER_EVENT, opened);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_PICKER_EVENT } from "@domicile-desktop/sdk/webview-element";

frame.addEventListener(WEBVIEW_PICKER_EVENT, (event) => {
  event.preventDefault(); // claim it
  pick(event.kind, event.value, event.options, {
    x: event.anchorX,
    y: event.anchorY + event.anchorHeight,
  }).then(
    (value) => event.choose(value),
    () => event.cancel(),
  );
});
```

<!-- /tabs -->

- **`preventDefault()`:** claims it. Unclaimed, the control keeps its value.
- **`kind`:** `color`, `date`, `time`, `datetime-local`, `month`, `week` or
  `list`; `WEBVIEW_PICKER_KINDS` gives each one's value format.
  **`value`**, **`min`**, **`max`**, **`step`:** the control's, as written.
  **`options`** and **`labels`:** a `<datalist>`'s suggestions, or a color
  input's.
- **`anchorX`**, **`anchorY`**, **`anchorWidth`**, **`anchorHeight`:** the
  control's box in the element's CSS pixels, to hang the picker from.
- **`choose(value)`:** picks it, in the kind's format. **`cancel()`:** keeps
  the old value.
- **One at a time.** A newer one replaces the open one, which is canceled and
  fires `domicile-picker-withdrawn`, as does one the page closes.

Manganese draws them over the page (`shells/manganese/page-requests/src/PickerAsk.tsx`).

## "Sign in with"

A site that signs in with an identity provider ("Sign in with Google",
FedCM) fires `domicile-identity` for each step of it, instead of Chrome's
account chooser:

<!-- tab: React -->

```tsx
import { WEBVIEW_IDENTITY_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const frame = frameRef.current; // the browser window's element
  const asked = (event: DomicileIdentityEvent) => {
    event.preventDefault(); // claim it
    show(event.step, event.site, event.providers(), event.accounts()).then(
      (account) => event.choose(account),
      () => event.dismiss(),
    );
  };
  frame?.addEventListener(WEBVIEW_IDENTITY_EVENT, asked);
  return () => frame?.removeEventListener(WEBVIEW_IDENTITY_EVENT, asked);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_IDENTITY_EVENT } from "@domicile-desktop/sdk/webview-element";

frame.addEventListener(WEBVIEW_IDENTITY_EVENT, (event) => {
  event.preventDefault(); // claim it
  show(event.step, event.site, event.providers(), event.accounts()).then(
    (account) => event.choose(account),
    () => event.dismiss(),
  );
});
```

<!-- /tabs -->

- **`preventDefault()`:** claims it. Unclaimed, the request fails.
- **`step`:** `loading`, `accounts`, `signed-out`, `verifying` or `error`;
  `WEBVIEW_IDENTITY_STEPS` gives what each shows and takes.
- **`button`:** the page asked from its own sign-in button, so show it over
  the page. False when the site offers it unasked, as many do on load: leave
  the page usable.
- **`site`**, **`purpose`:** the site signing in and what for (`sign-in`,
  `sign-up`, `use`, `continue`), to title it.
- **`providers()`**, **`accounts()`:** each account names its provider and
  what signing in with it `shared`s with the site the first time. A
  provider lists the site's privacy policy and terms of service.
- **`choose(account)`:** signs in. **`signInToProvider(provider)`:** opens
  the provider's sign-in page in a browser window, when signed out or for
  another account. **`moreDetails()`:** opens an `error`'s page.
  **`dismiss()`:** the user's close, which quiets the site's unasked offers
  for a while, as Chrome's ✕ does.
- **One step at a time.** The next step replaces the open one, which fires
  `domicile-identity-withdrawn`, as does one the browser drops.

Manganese asks over the page after the site's button, and in the page's
corner otherwise (`shells/manganese/page-requests/src/IdentityAsk.tsx`).

## Error, warning and crashed pages

The engine draws no error page, certificate or Safe Browsing warning, or
crashed page: the page is left blank and the element says why.

<!-- tab: React -->

```tsx
import { WEBVIEW_PAGE_FAILURE_CHANGE_EVENT } from "@domicile-desktop/sdk/webview-element";

useEffect(() => {
  const view = viewRef.current; // the <webview>
  const changed = () => {
    setFailure(view?.pageFailure ?? ""); // "" once a page loads
  };
  view?.addEventListener(WEBVIEW_PAGE_FAILURE_CHANGE_EVENT, changed);
  return () =>
    view?.removeEventListener(WEBVIEW_PAGE_FAILURE_CHANGE_EVENT, changed);
}, []);
```

<!-- tab: JavaScript -->

```js
import { WEBVIEW_PAGE_FAILURE_CHANGE_EVENT } from "@domicile-desktop/sdk/webview-element";

view.addEventListener(WEBVIEW_PAGE_FAILURE_CHANGE_EVENT, () => {
  showFailure(view.pageFailure); // "" once a page loads
});
```

<!-- /tabs -->

- **`pageFailure`:** `network`, `http`, `certificate` or `warning`, or `""`.
  **`pageFailureUrl`:** the address that failed. **`pageFailureError`:**
  Chromium's name for the error, such as `ERR_NAME_NOT_RESOLVED`.
  **`pageFailureHttpStatus`:** the status for `http`.
- **`proceedPastWarning()`:** loads the page a certificate or safety warning
  stopped, only when **`pageFailureCanProceed`**.
- A crashed page sets `renderProcessGone` instead
  (`domicile-render-process-change`); `reload()` brings it back.

Manganese draws these over the page
(`shells/manganese/browser/src/PageProblem.tsx`).
