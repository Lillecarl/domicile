import { describe, expect, it, jest } from "bun:test";
import { Err, Ok } from "@cprussin/option-result";
import type { Files } from "@domicile-desktop/sdk/desktop/files";
import { fakeListening } from "@domicile-desktop/sdk/fake-desktop";
import type { Listened as Heard } from "@domicile-desktop/sdk/system";
import {
  FileType,
  Listened,
  SystemErrorKind,
} from "@domicile-desktop/sdk/system";
import { spyOnConsoleError } from "@domicile-desktop/test-support/console-error";
import { act, renderHook } from "@testing-library/react";

import { useWallpapers } from "./useWallpapers";

const FOLDER = [
  { fileType: FileType.File, name: "b.png" },
  { fileType: FileType.File, name: "notes.txt" },
  { fileType: FileType.Directory, name: "old.jpg" },
  { fileType: FileType.Symlink, name: "a.JPG" },
  { fileType: FileType.File, name: "c.webp" },
];

const NOT_FOUND = { kind: SystemErrorKind.NotFound, message: "gone" };

// Created outside render, since a new one reads again.
const files: Pick<Files, "readDir" | "stat" | "watch"> = {
  readDir: (path) =>
    Promise.resolve(path === "Walls" ? Ok(FOLDER) : Err(NOT_FOUND)),
  stat: (path) =>
    Promise.resolve(
      path === "Walls" || path === "/gone"
        ? Ok({
            fileType: FileType.Directory,
            modifiedMs: undefined,
            realPath: undefined,
            size: 0,
          })
        : Ok({
            fileType: FileType.File,
            modifiedMs: undefined,
            realPath: undefined,
            size: 1,
          }),
    ),
  watch: () => Promise.resolve(fakeListening<Heard<string>>().answer()),
};

/** The hook on `~/Walls`, whose images and changes the test sets. */
const watching = async () => {
  jest.useFakeTimers();
  const folder = { images: ["a.png"] };
  const changes = fakeListening<Heard<string>>();
  const watched: string[] = [];
  const changing: typeof files = {
    ...files,
    readDir: () =>
      Promise.resolve(
        Ok(folder.images.map((name) => ({ fileType: FileType.File, name }))),
      ),
    watch: (path) => {
      watched.push(path);
      return Promise.resolve(changes.answer());
    },
  };
  const wallpapers = { dark: ["~/Walls"], light: ["/srv/day.jpg", "~/Walls"] };
  const hook = renderHook(() => useWallpapers(changing, wallpapers));
  await settled();
  return {
    changes,
    folder,
    /** The folder says `item`, then goes quiet for `ms`. */
    hears: async (item: Heard<string>, ms: number) => {
      changes.say(item);
      await settled();
      act(() => {
        jest.advanceTimersByTime(ms);
      });
      await settled();
    },
    hook,
    watched,
  };
};

/** Lets the hook's promises settle. */
const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 20; turn++) {
      await Promise.resolve();
    }
  });

/** How long a folder is quiet before it is listed again. */
const QUIET_MS = 1000;

describe("useWallpapers", () => {
  it("lists a folder's images by name, from the home for `~/`", async () => {
    const wallpapers = {
      dark: ["~/Walls"],
      light: ["https://example.com/a.jpg"],
    };
    const { result } = renderHook(() => useWallpapers(files, wallpapers));
    await settled();

    expect(result.current).toEqual({
      dark: ["Walls/a.JPG", "Walls/b.png", "Walls/c.webp"],
      light: ["https://example.com/a.jpg"],
    });
  });

  it("keeps web addresses and image files, in the config's order", async () => {
    const wallpapers = {
      dark: ["https://example.com/a.jpg", "/srv/night.jpg"],
      light: ["/srv/day.jpg"],
    };
    const { result } = renderHook(() => useWallpapers(files, wallpapers));
    await settled();

    expect(result.current).toEqual(wallpapers);
  });

  it("is nothing until the folders are read", async () => {
    const wallpapers = { dark: ["~/Walls"], light: ["/srv/day.jpg"] };
    const { result } = renderHook(() => useWallpapers(files, wallpapers));

    expect(result.current).toBeUndefined();
    await settled();
  });

  it("drops a folder it cannot read, and says why", async () => {
    const logged = spyOnConsoleError().mockImplementation(() => {
      /* asserted below */
    });
    const wallpapers = {
      dark: ["/gone", "/srv/night.jpg"],
      light: ["/srv/day.jpg"],
    };
    const { result } = renderHook(() => useWallpapers(files, wallpapers));
    await settled();

    expect(result.current?.dark).toEqual(["/srv/night.jpg"]);
    expect(logged).toHaveBeenCalledWith(
      "[wallpaper]",
      "cannot list the wallpaper folder /gone",
      JSON.stringify(NOT_FOUND),
    );
    logged.mockRestore();
  });

  it("lists a folder again once a photograph added to it is written", async () => {
    const { folder, hears, hook, watched } = await watching();
    expect(watched).toEqual(["Walls"]);

    folder.images = ["a.png", "b.png"];
    await hears(Listened.Heard("/home/ada/Walls/b.png"), QUIET_MS - 1);
    // Still being written.
    await hears(Listened.Heard("/home/ada/Walls/b.png"), QUIET_MS - 1);
    expect(hook.result.current?.dark).toEqual(["Walls/a.png"]);
    act(() => {
      jest.advanceTimersByTime(1);
    });
    await settled();

    expect(hook.result.current).toEqual({
      dark: ["Walls/a.png", "Walls/b.png"],
      light: ["/srv/day.jpg", "Walls/a.png", "Walls/b.png"],
    });
    jest.useRealTimers();
  });

  it("lists again after changes it missed, and not for other files", async () => {
    const { folder, hears, hook } = await watching();

    folder.images = ["b.png"];
    await hears(Listened.Heard("/home/ada/Walls/notes.txt"), QUIET_MS);
    expect(hook.result.current?.dark).toEqual(["Walls/a.png"]);
    await hears(Listened.Missed(), QUIET_MS);

    expect(hook.result.current?.dark).toEqual(["Walls/b.png"]);
    jest.useRealTimers();
  });

  // As when the kernel dropped changes, more than it keeps.
  it("lists again after a change of the folder itself", async () => {
    const { folder, hears, hook } = await watching();

    folder.images = ["b.png"];
    await hears(Listened.Heard("/home/ada/Walls"), QUIET_MS);

    expect(hook.result.current?.dark).toEqual(["Walls/b.png"]);
    jest.useRealTimers();
  });

  it("stops watching once the wallpaper goes", async () => {
    const { changes, hook } = await watching();
    changes.say(Listened.Missed());
    await settled();

    hook.unmount();

    expect(changes.stopped).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
    jest.useRealTimers();
  });

  it("shows a folder it cannot watch, and says why", async () => {
    const logged = spyOnConsoleError().mockImplementation(() => {
      /* asserted below */
    });
    const unwatched: typeof files = {
      ...files,
      watch: () => Promise.resolve(Err(NOT_FOUND)),
    };
    const wallpapers = { dark: ["~/Walls"], light: ["/srv/day.jpg"] };
    const { result } = renderHook(() => useWallpapers(unwatched, wallpapers));
    await settled();

    expect(result.current?.dark).toHaveLength(3);
    expect(logged).toHaveBeenCalledWith(
      "[wallpaper]",
      "cannot watch the wallpaper folder Walls",
      JSON.stringify(NOT_FOUND),
    );
    logged.mockRestore();
  });

  it("never lists folders the config no longer names", async () => {
    const starting = Promise.withResolvers<void>();
    const slow: typeof files = {
      ...files,
      watch: async (path) => {
        await starting.promise;
        return files.watch(path);
      },
    };
    const old = { dark: ["~/Walls"], light: [] };
    const now = { dark: ["/srv/night.jpg"], light: [] };
    const { rerender, result } = renderHook(
      ({ wallpapers }) => useWallpapers(slow, wallpapers),
      { initialProps: { wallpapers: old } },
    );
    await settled();
    rerender({ wallpapers: now });
    await settled();

    starting.resolve();
    await settled();

    expect(result.current).toEqual(now);
  });
});
