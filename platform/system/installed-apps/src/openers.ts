// The applications that open a file, its default first, and the argv each
// opens it with.

import type { Option, Result } from "@cprussin/option-result";
import { None, Ok } from "@cprussin/option-result";
import type { SystemError } from "@domicile-desktop/sdk/system";
import type { AppsDesktop } from "./apps-desktop";

import { contentTypeOf, readsAsText } from "./content-type";
import { dataDirs } from "./data-dirs";
import type { DesktopEntry } from "./desktop-entry";
import { inTerminal } from "./desktop-entry";
import { desktopEnvironment, setVariable } from "./environment";
import { commandOf } from "./exec";
import { installedApp, installedApps } from "./installed";
import { defaultApps } from "./mime-apps";
import { allOk } from "./results";
import { supertypesOf } from "./supertypes";
import { terminalOf } from "./terminal";

/** What can open a file. */
export type Openers = {
  /** The file's content type, by name. Nothing when no glob matches. */
  contentType: Option<string>;
  /**
   * The installed applications for the type and its supertypes (see
   * `./supertypes`), nearest first: every type's defaults from
   * `mimeapps.list` in their order (see `./mime-apps`), then, type by type,
   * the rest whose `MimeType` lists it, by name. When none opens the type
   * and the file reads as text, such as a PEM key, those for text/plain. The
   * first is the one to open it with.
   */
  apps: DesktopEntry[];
  /** The argv that opens the file with `app`. */
  command: (app: DesktopEntry) => string[];
};

/**
 * What can open `path`: relative to home, as every system call's path is, or
 * absolute.
 *
 * The application `domicile open` would run comes first, as
 * `domicile open --which` says, so this agrees with what opening the file
 * does. The rest come from `MimeType`, the defaults and subclasses only:
 * aliases and `mimeapps.list`'s added and removed associations are not read.
 * A launcher falls back to `xdg-open` when this offers nothing.
 */
export const openers = async (
  domicile: AppsDesktop,
  path: string,
): Promise<Result<Openers, SystemError>> =>
  (await desktopEnvironment(domicile)).andThenAsync(async (variables) => {
    const file = path.startsWith("/") ? path : `${homeOf(variables)}/${path}`;
    const terminal = terminalOf(variables);
    return (await dataDirs(domicile)).andThenAsync(async (dirs) =>
      (await contentTypeOf(domicile, dirs, path)).andThenAsync(
        async (contentType) =>
          (
            await contentType.match({
              None: () => Promise.resolve(Ok<DesktopEntry[], SystemError>([])),
              Some: (type) => appsOrText(domicile, dirs, path, type, terminal),
            })
          ).andThenAsync(async (apps) =>
            (await openedWith(domicile, dirs, file, terminal)).map((first) => ({
              apps: first.match({
                None: () => apps,
                Some: (app) => [app, ...apps.filter(({ id }) => id !== app.id)],
              }),
              command: (app: DesktopEntry) => commandFor(app, file),
              contentType,
            })),
          ),
      ),
    );
  });

/**
 * The application `domicile open` would run for `file`, or nothing when it
 * would run none. The `domicile` is the running desktop's own, first on its
 * `PATH`.
 */
const openedWith = async (
  domicile: AppsDesktop,
  dirs: readonly string[],
  file: string,
  terminal: readonly string[] | undefined,
): Promise<Result<Option<DesktopEntry>, SystemError>> =>
  (
    await domicile.processes.run(["domicile", "open", "--which", file])
  ).andThenAsync(({ code, stdout }) => {
    const id = stdout.trim();
    return code !== 0 || id === ""
      ? Promise.resolve(Ok(None<DesktopEntry>()))
      : installedApp(domicile, dirs, id, terminal);
  });

/** The type a file that reads as text opens as when nothing opens its own. */
const TEXT = "text/plain";

/**
 * The installed applications for `contentType`, or for text/plain when there
 * are none and `path` reads as text, as `domicile open` falls back.
 */
const appsOrText = async (
  domicile: AppsDesktop,
  dirs: readonly string[],
  path: string,
  contentType: string,
  terminal: readonly string[] | undefined,
): Promise<Result<DesktopEntry[], SystemError>> =>
  (await appsFor(domicile, dirs, contentType, terminal)).andThenAsync(
    async (apps) =>
      apps.length > 0 || contentType.startsWith("inode/")
        ? Ok<DesktopEntry[], SystemError>(apps)
        : (await readsAsText(domicile, path)).andThenAsync(async (text) =>
            text
              ? appsFor(domicile, dirs, TEXT, terminal)
              : Ok<DesktopEntry[], SystemError>(apps),
          ),
  );

/** The installed applications for `contentType`, in `Openers.apps`'s order. */
const appsFor = async (
  domicile: AppsDesktop,
  dirs: readonly string[],
  contentType: string,
  terminal: readonly string[] | undefined,
): Promise<Result<DesktopEntry[], SystemError>> =>
  (await installedApps(domicile, dirs, terminal)).andThenAsync(
    async (installed) =>
      (await supertypesOf(domicile, dirs, contentType)).andThenAsync(
        async (supertypes) => {
          const types = [contentType, ...supertypes];
          return allOk(
            await Promise.all(types.map((type) => defaultApps(domicile, type))),
          ).map((defaults) => {
            const byId = new Map(installed.map((app) => [app.id, app]));
            const first = defaults.flat().flatMap((id) => {
              const app = byId.get(id);
              return app === undefined ? [] : [app];
            });
            const rest = types.flatMap((type) =>
              installed
                .filter((app) => app.mimeTypes.includes(type))
                .toSorted((a, b) => a.name.localeCompare(b.name)),
            );
            return [...new Set([...first, ...rest])];
          });
        },
      ),
  );

const homeOf = (variables: ReadonlyMap<string, string>): string => {
  const home = setVariable(variables, "HOME");
  if (home === undefined) {
    throw new Error("the desktop has no HOME to open a file under");
  } else {
    return home;
  }
};

/** `app`'s argv for `file`. It was read once already, so it reads again. */
const commandFor = (app: DesktopEntry, file: string): string[] =>
  commandOf(app.exec, file).match({
    None: () => {
      throw new Error(`${app.id}'s Exec could not be read again`);
    },
    Some: (command) => inTerminal(app.terminal, command),
  });
