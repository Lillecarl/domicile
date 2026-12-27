import { describe, expect, it } from "bun:test";

import { electronPaths, pathsUnder } from "./paths.ts";

const home = "/home/me";

describe(electronPaths, () => {
  it("puts the app's data in the config home, under its product name", () => {
    const paths = electronPaths({
      env: {},
      execPath: "/usr/libexec/domicile/bun",
      home,
      productName: "Claude",
      temp: "/tmp",
      userDirs: undefined,
    });

    expect(paths).toMatchObject({
      appData: "/home/me/.config",
      assets: "/usr/libexec/domicile",
      cache: "/home/me/.cache",
      exe: "/usr/libexec/domicile/bun",
      home,
      temp: "/tmp",
      userCache: "/home/me/.cache/Claude",
      userData: "/home/me/.config/Claude",
    });
  });

  it("follows XDG_CACHE_HOME and XDG_CONFIG_HOME", () => {
    const paths = electronPaths({
      env: { XDG_CACHE_HOME: "/data/cache", XDG_CONFIG_HOME: "/data/config" },
      execPath: "/bin/bun",
      home,
      productName: "Claude",
      temp: "/tmp",
      userDirs: undefined,
    });

    expect(paths.userCache).toBe("/data/cache/Claude");
    expect(paths.userData).toBe("/data/config/Claude");
  });

  it("reads the user's folders from user-dirs.dirs, with the usual names when it says nothing", () => {
    const paths = electronPaths({
      env: {},
      execPath: "/bin/bun",
      home,
      productName: "Claude",
      temp: "/tmp",
      userDirs: `# written by xdg-user-dirs-update\nXDG_DOWNLOAD_DIR="$HOME/Incoming"\nXDG_MUSIC_DIR="/srv/music"\n`,
    });

    expect(paths).toMatchObject({
      desktop: "/home/me/Desktop",
      documents: "/home/me/Documents",
      downloads: "/home/me/Incoming",
      music: "/srv/music",
      pictures: "/home/me/Pictures",
      userDesktop: "/home/me/Desktop",
      videos: "/home/me/Videos",
    });
  });
});

describe(pathsUnder, () => {
  it("names the folders Electron keeps in userData", () => {
    expect(Object.fromEntries(pathsUnder("/home/me/.config/Claude"))).toEqual({
      crashDumps: "/home/me/.config/Claude/Crashpad",
      logs: "/home/me/.config/Claude/logs",
      sessionData: "/home/me/.config/Claude",
    });
  });
});
