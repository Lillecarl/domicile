// The applications installed on the desk, which the compositor reads from
// the desktop entries in the XDG data directories, and which open a file.
// See docs/SHELL-SYSTEM-ACCESS.md.

import type { System } from "./system-calls";

/** Refused while the desktop is locked, and to an app module. */
export type Apps = {
  installed: System["apps"];
  openers: System["openers"];
  defaults: System["defaultApps"];
};

export const apps = (
  calls: Pick<System, "apps" | "defaultApps" | "openers">,
): Apps => ({
  defaults: (contentType) => calls.defaultApps(contentType),
  installed: () => calls.apps(),
  openers: (path) => calls.openers(path),
});
