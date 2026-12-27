// The directories `app.getPath()` names, as Electron finds them on Linux.

import { dirname, join } from "node:path";

export type PathName =
  | "appData"
  | "assets"
  | "cache"
  | "desktop"
  | "documents"
  | "downloads"
  | "exe"
  | "home"
  | "module"
  | "music"
  | "pictures"
  | "temp"
  | "userCache"
  | "userData"
  | "userDesktop"
  | "videos";

export type PathsInput = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly execPath: string;
  readonly home: string;
  readonly productName: string;
  readonly temp: string;
  /** The text of `$XDG_CONFIG_HOME/user-dirs.dirs`, if there is one. */
  readonly userDirs: string | undefined;
};

/**
 * Each path `app.getPath()` answers before the app sets any, but those under
 * `userData`.
 */
export const electronPaths = (
  input: PathsInput,
): Readonly<Record<PathName, string>> => {
  const appData = input.env.XDG_CONFIG_HOME ?? join(input.home, ".config");
  const cache = input.env.XDG_CACHE_HOME ?? join(input.home, ".cache");
  const userData = join(appData, input.productName);
  const folders = userFolders(input.userDirs, input.home);
  const desktop = folders.DESKTOP ?? join(input.home, "Desktop");
  return {
    appData,
    assets: dirname(input.execPath),
    cache,
    desktop,
    documents: folders.DOCUMENTS ?? join(input.home, "Documents"),
    downloads: folders.DOWNLOAD ?? join(input.home, "Downloads"),
    exe: input.execPath,
    home: input.home,
    module: input.execPath,
    music: folders.MUSIC ?? join(input.home, "Music"),
    pictures: folders.PICTURES ?? join(input.home, "Pictures"),
    temp: input.temp,
    userCache: join(cache, input.productName),
    userData,
    userDesktop: desktop,
    videos: folders.VIDEOS ?? join(input.home, "Videos"),
  };
};

/** The paths that follow `userData` until the app sets them, by name. */
export const pathsUnder = (userData: string): ReadonlyMap<string, string> =>
  new Map([
    ["crashDumps", join(userData, "Crashpad")],
    ["logs", join(userData, "logs")],
    ["sessionData", userData],
  ]);

/** `XDG_<NAME>_DIR="…"` lines of user-dirs.dirs, `$HOME` expanded. */
const userFolders = (
  text: string | undefined,
  home: string,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    (text ?? "")
      .split("\n")
      .map((line) => /^XDG_([A-Z]+)_DIR="(.*)"$/.exec(line.trim()))
      .filter((match) => match !== null)
      .map(([, name = "", value = ""]) => [
        name,
        value.replace(/^\$HOME/, home),
      ]),
  );
