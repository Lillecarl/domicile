# The launcher

**Meta+Space** (or Meta+D, the bar's launcher button, or a tab strip's "+")
opens a search box.
Every row is something Enter can do. Source: `src/`.

## Rows, in order

1. For a `!` tag (`!wiki`, `!yt`, …): the tagged site's page for the words, if
   it has one, then a search on that site, with its logo. `!gh` with a name
   (`cprussin` or `cprussin/domicile`) goes to that GitHub page.
2. A URL, if the line is one.
3. Applications and bookmarks (the `applications` option), as one list by
   name.
4. Open windows whose title, site or application's name holds every word
   typed, in any case; title matches first, then the last used. Enter shows the window's
   workspace and tab and gives it the keyboard (`LauncherWindowPicked`), so
   no second window opens, even when an agent's seat holds the window. The
   shell lists them in the `windows` prop.
5. A path, if the line is spelled like one.
6. Files from the compositor's index of the home directory.
7. A Google search for the line as typed. Always present.

While the last word starts with `!`, the tags it could be (`!p` and `!t`
included) head
the list, each with what it does. Enter, Tab or a click fills the tag in rather
than launching.

The site (2) and the search (7) each have a row beside them for every profile
but the default one, in the desk's order, such as Private; until the desk lists
its profiles, one that opens them in a private browser. `!p` anywhere in the line offers only the web rows (1, 2
and 7), all private. `!g` offers only its Google search (1), so Enter
searches without the matches. Opened over a private browser window, the box starts
with `!p `. A private browser's address bar is tinted the `private`
color and says "Private"; its new windows are private too. See
[private browsing](../../../../docs/SHELL-BROWSER-WINDOWS.md#private-browsing).

`!t` offers only the open browser pages (4) that hold the other words, or every
page for none, and the box counts only them:

- `!p`, or the private profile's tag, leaves only the private ones. Another
  profile's tag leaves only that profile's. `!t` wins over the site tags.
- The shell orders the windows (`shell/src/launcher-windows.ts`): the last used
  first, then those never used, then the current one.
- App windows and extension popups are not pages. They are found as windows
  (4), by application name.
- Ctrl+Shift+A in a browser window opens the launcher with `!t `, through the
  `line` prop. A private window's keeps its `!p `.
- A private window's row and preview are marked `data-domicile-private`, so an
  agent's screenshot hides them.

`@domicile-desktop/manganese-address/typed-address` decides whether a line is a site or a search.
Browser address bars use the same rule.

## Sources

- **Applications**: the compositor reads desktop entries and icons for
  `@domicile-desktop/system-apps` (`domicile.apps`, `src/app-search.ts`).
  Icons come from `theme.icon_theme`, then `hicolor`. Entries are read while the launcher is closed, so rows
  don't shift when it opens; typing searches that list.
- **Bookmarks**: open as a page. The icon is the one the page named when last
  previewed or visited, else the one `system-apps` fetched with `curl`.
- **Files**: the compositor's index matches the query and returns the top
  results. While indexing is unfinished, the panel says so and re-queries.

## Opening a file

- **Enter** runs `xdg-open` on the file (`shells/manganese/window-management/src/open-command.ts`).
  In a desktop that is `domicile open`, which opens it as a terminal or an
  app would: see [docs/LAUNCHER.md](../../../../docs/LAUNCHER.md#opening-files).
  When nothing opens it, Enter asks, as Shift+Enter does.
- **Shift+Enter** asks which to open it with, in the AppChooser portal's dialog
  (`src/OpenWith.tsx`). Shift+Enter on any other row acts as Enter.
- The dialog lists what `domicile.apps.openers(path)` offers, which the
  compositor reads with `domicile_xdg::opening`, as `domicile open` does.
  First is the app Enter would open it with, even a `NoDisplay` one, so the
  dialog and Enter always agree. Then every type's defaults from
  `mimeapps.list`, `domicile-mimeapps.list` first, the type's own before its
  supertypes' (`mime/subclasses`, and `text/plain` for every `text/*`); then
  installed entries whose `MimeType` lists one, by name. The type comes from
  shared-mime-info's `mime/globs2`, by name; a directory is
  `inode/directory`, and a file no glob matches is `text/plain` when it reads
  as text. A text file nothing opens by its type, such as a PEM key, offers
  `text/plain`'s apps. A file nothing opens offers every installed entry whose
  `Exec` takes a file (`%f`, `%F`, `%u` or `%U`), by name; the dialog says so and adds a box to filter them.
  `NoDisplay` entries are not offered otherwise.
  `Terminal` entries are offered, and run in the config's `terminal`, only
  when it names one ([SHELL-CONFIG.md](/docs/SHELL-CONFIG.md#terminal)).
- URLs and searches open as a page.

## Preview

A preview of the highlighted row sits beside the list. It updates once typing
settles, and keeps the last preview until then.

- **Text file**: the start of the file, highlighted with `lowlight` in the
  theme's colors. Variables and types take the launcher preset's
  `syntaxVariable` and `syntaxType` tokens.
- **Folder**: a grid of its contents; images show as thumbnails.
- **Audio**: tags and cover art, over a player. Told by content, not name:
  ID3v1 (MP3), ID3v2 (MP3, WAV, AIFF), FLAC, Ogg Vorbis and Opus, MP4.
- **Video**: one frame from 10% in.
- **Image or PDF**: loaded from `domicile://home/`.
- **URL or search**: the page, in the row's profile, signed in as it will
  open; the default profile's for a plain row, privately for a private one.
  Moving to a row in another profile loads the page there afresh.
- **Bookmark**: the page, signed in, so its icon can be learned.
- **Inbox**: its account and unread count, and the sender, subject and age of
  the newest message in each of its eight newest unread conversations, from
  the shell's `glances`. Gmail reads them with the API; Messages gives only a
  count.
- **Application**: the image named by `X-Domicile-Preview`, or else its
  description and the command Enter runs.
- **Window**: its icon, title and workspace.

## Behavior

- The highlight starts on the first row. The pointer moves it.
- A pick runs once the launcher has finished closing and a frame without it
  has been painted, so nothing it opens sees the launcher. A screenshot app
  would shoot it.
- While the launcher is open, bindings that work windows are ignored. See
  [Keys](../../window-management/docs/KEYS.md#commands).
