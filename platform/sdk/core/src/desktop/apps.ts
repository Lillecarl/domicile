// The applications installed on the desk, which the compositor reads from
// the desktop entries in the XDG data directories, which open a file, how
// each is named and drawn, and the desk's terminal.
// See docs/SHELL-SYSTEM-ACCESS.md.

import type { System } from "./system-calls";

/** Refused while the desktop is locked, and to an app module. */
export type Apps = {
  installed: System["apps"];
  openers: System["openers"];
  defaults: System["defaultApps"];
  names: System["appNames"];
  icons: System["icons"];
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
