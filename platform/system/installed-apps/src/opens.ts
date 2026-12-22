// Whether opening a file would run anything, before opening it, so a shell
// can say when nothing would.

import type { Result } from "@cprussin/option-result";
import type { SystemError } from "@domicile-desktop/sdk/system";
import type { AppsDesktop } from "./apps-desktop";

/**
 * Whether an installed application opens `path`, as `domicile open` would:
 * `domicile open --which` names one. `path` is relative to home, as every
 * system call's path is, or absolute. A process runs in the home, so a
 * relative path goes as `./path`, which a name starting with `-` can't turn
 * into an option. See `open-command.ts` in window management.
 */
export const opens = async (
  domicile: Pick<AppsDesktop, "processes">,
  path: string,
): Promise<Result<boolean, SystemError>> =>
  (
    await domicile.processes.run([
      "domicile",
      "open",
      "--which",
      path.startsWith("/") ? path : `./${path}`,
    ])
  ).map(({ code, stdout }) => code === 0 && stdout.trim() !== "");

/**
 * That no app opens the file `name`, for a shell to say so, naming the kind
 * of file by its extension.
 */
export const nothingOpens = (name: string): string =>
  `No app on this computer can open ${kindOf(name)}.`;

/**
 * That no app is set up for the file `name`, over a list of every app, naming
 * the kind of file by its extension.
 */
export const pickAnyApp = (name: string): string =>
  `No app is set up for ${kindOf(name)}. Pick any app to try.`;

/** The kind of file `name` is, as ".kra files", or "this file" without one. */
const kindOf = (name: string): string => {
  const base = name.slice(name.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 || dot === base.length - 1
    ? "this file"
    : `${base.slice(dot).toLowerCase()} files`;
};
