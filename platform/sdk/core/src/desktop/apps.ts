// The applications installed on the desk, which the compositor reads from
// the desktop entries in the XDG data directories, which open a file, how
// each is named and drawn, and the desk's terminal.
// See docs/SHELL-SYSTEM-ACCESS.md.

import type { System } from "./system-calls";

/** Refused while the desktop is locked, and to an app module. */
export type Apps = {
  /**
   * The applications installed on the desk, from the desktop entries in the XDG
   * data directories: an ID in an earlier directory hides the same ID in later
   * ones. Read anew on each call. To name a window's app, use
   * {@link Apps.names}: a window's ID can leave out the entry's `.desktop`.
   */
  installed: System["apps"];
  /**
   * What opens the file or folder at `path`: the application `domicile open`
   * runs first, then each type's `mimeapps.list` defaults and the rest that
   * declare it, nearest type first. A text file nothing opens by its type
   * offers text/plain's.
   */
  openers: System["openers"];
  /**
   * The desktop file IDs `mimeapps.list` sets as `contentType`'s default, most
   * preferred first, installed or not.
   */
  defaults: System["defaultApps"];
  /**
   * Each of `ids`, an app ID as a window, a portal or a notification names an
   * application, named and drawn by its desktop entry: the one whose desktop
   * file ID it is, else the first whose ID, `StartupWMClass` or `Name` is it
   * or its last reverse-DNS part. With none, it is named by that part.
   */
  names: System["appNames"];
  /**
   * The icons found for `names`, each an icon theme's name or an absolute path,
   * each found once. A name with none falls back to its `-symbolic` one; one
   * with no drawable icon is left out.
   */
  icons: System["icons"];
  /**
   * The terminal the desk's config names: an argv that opens one, and runs an
   * argv put after it. None when it names none.
   */
  terminal: System["deskTerminal"];
};

export const apps = (
  calls: Pick<
    System,
    "appNames" | "apps" | "defaultApps" | "deskTerminal" | "icons" | "openers"
  >,
): Apps => ({
  defaults: (contentType) => calls.defaultApps(contentType),
  icons: (names, query) => calls.icons(names, query),
  installed: () => calls.apps(),
  names: (ids) => calls.appNames(ids),
  openers: (path) => calls.openers(path),
  terminal: () => calls.deskTerminal(),
});
