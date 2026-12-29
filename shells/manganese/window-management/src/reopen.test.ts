import { describe, expect, it } from "bun:test";
import { Err, Ok } from "@cprussin/option-result";
import type { InstalledApp } from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";

import { ClosedWindow, Reopening } from "./recently-closed";
import type { ReopenDesktop } from "./reopen";
import { reopened } from "./reopen";
import { ShellWindow } from "./window";

const SLOT = { neighbor: undefined, workspace: "2" };

/** An installed app with `id` and `command`. */
const entry = (
  id: string,
  command: readonly string[],
  windowClass?: string,
): InstalledApp => ({
  command: [...command],
  comment: undefined,
  genericName: undefined,
  icon: undefined,
  id,
  keywords: [],
  mimeTypes: [],
  name: id,
  noDisplay: false,
  origin: undefined,
  preview: undefined,
  terminal: false,
  windowClass,
});

/** A desktop with `apps` installed, that keeps what it launched. */
const desktopWith = (
  apps: readonly InstalledApp[],
  restored: string | undefined = undefined,
) => {
  const launched: (readonly string[])[] = [];
  const asked: string[] = [];
  const desktop: ReopenDesktop = {
    apps: { installed: () => Promise.resolve(Ok([...apps])) },
    browser: {
      restoreClosed: (id) => {
        asked.push(id);
        return Promise.resolve(restored);
      },
    },
  };
  const launch = (argv: readonly string[]) => {
    launched.push(argv);
  };
  return { asked, desktop, launch, launched };
};

const foot = (id: string) => ({
  ...ShellWindow.App(id, "foot"),
  desktopId: "foot",
});

describe("reopened", () => {
  it("asks the engine for a browser window and waits for the new one, its bar as it was", async () => {
    const bar = { appStart: undefined, barHiddenAt: "https://docs.rs/" };
    const { asked, desktop, launch } = desktopWith([], "9");

    expect(
      await reopened(
        desktop,
        ClosedWindow.Browser("2", SLOT, bar),
        () => [],
        launch,
      ),
    ).toEqual(Reopening.Browser("browser:9", SLOT, bar));
    expect(asked).toEqual(["2"]);
  });

  it("brings back nothing of a browser window the engine kept nothing of", async () => {
    const { desktop, launch } = desktopWith([]);

    expect(
      await reopened(
        desktop,
        ClosedWindow.Browser("2", SLOT),
        () => [],
        launch,
      ),
    ).toBeUndefined();
  });

  it("starts a client's app from the entry its desktop id names", async () => {
    const { desktop, launch, launched } = desktopWith([
      entry("org.example.Editor.desktop", ["editor"]),
      entry("Foot.desktop", ["foot", "--server"]),
    ]);

    expect(
      await reopened(
        desktop,
        ClosedWindow.App("foot", SLOT),
        () => [foot("1"), ShellWindow.App("2", "editor")],
        launch,
      ),
    ).toEqual(Reopening.App("foot", SLOT, ["app:1"]));
    expect(launched).toEqual([["foot", "--server"]]);
  });

  it("counts the app's windows open when it starts, not when asked", async () => {
    const { desktop, launch } = desktopWith([entry("Foot.desktop", ["foot"])]);
    let windows: readonly ShellWindow[] = [];
    const asking = reopened(
      desktop,
      ClosedWindow.App("foot", SLOT),
      () => windows,
      launch,
    );
    // Opened while the desk's apps are read.
    windows = [foot("1")];

    expect(await asking).toEqual(Reopening.App("foot", SLOT, ["app:1"]));
  });

  it("finds the entry whose window class is the desktop id", async () => {
    const { desktop, launch, launched } = desktopWith([
      entry("chat.desktop", ["chat"], "Chat-App"),
    ]);

    await reopened(
      desktop,
      ClosedWindow.App("chat-app", SLOT),
      () => [],
      launch,
    );

    expect(launched).toEqual([["chat"]]);
  });

  it("starts nothing for a desktop id no entry names", async () => {
    const { desktop, launch, launched } = desktopWith([
      entry("foot.desktop", ["foot"]),
    ]);

    expect(
      await reopened(
        desktop,
        ClosedWindow.App("htop-run", SLOT),
        () => [],
        launch,
      ),
    ).toBeUndefined();
    expect(launched).toEqual([]);
  });

  it("throws when the desk's apps can't be read", async () => {
    const desktop: ReopenDesktop = {
      ...desktopWith([]).desktop,
      apps: {
        installed: () =>
          Promise.resolve(
            Err({
              kind: SystemErrorKind.Locked,
              message: "the desk is locked",
            }),
          ),
      },
    };

    await expect(
      reopened(
        desktop,
        ClosedWindow.App("foot", SLOT),
        () => [],
        () => {
          throw new Error("nothing launches when the desk is locked");
        },
      ),
    ).rejects.toThrow("the desk is locked");
  });
});
