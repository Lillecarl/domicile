import { describe, expect, it } from "bun:test";
import { Err, None, Ok, Some } from "@cprussin/option-result";
import type { BrowserWindow } from "@domicile-desktop/sdk/desktop/browser";
import {
  FakeDesktop,
  fakeBrowserWindow,
  fakeListening,
} from "@domicile-desktop/sdk/fake-desktop";
import type { SystemError } from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";
import { ResizeEdge, WindowRequest } from "@domicile-desktop/sdk/window-state";
import type { Display } from "@domicile-desktop/sdk-component-library/display-source";
import { act, fireEvent, renderHook } from "@testing-library/react";

import { Direction } from "./direction";
import type { FloatingOptions } from "./floating/floating-rules";
import { floatingRulesSchema } from "./floating/floating-rules";
import { EDGE } from "./rect";
import { useWindows } from "./useWindows";
import { appWindowId, browserWindowId } from "./window";
import {
  activeIdOf,
  currentHere,
  WindowAction,
  windowActedOn,
  workspaceOn,
} from "./window-state";
import { windowsOn } from "./workspace";

const LEFT: Display = {
  name: "left",
  position: [0, 0],
  scale: 1,
  size: [1920, 1080],
};

const RIGHT: Display = { ...LEFT, name: "right", position: [1920, 0] };

/** A fake host that records calls and lets a test send window state. */
const client = () => {
  const fake = new FakeDesktop();
  const called = (method: string) =>
    fake.calls.filter(([name]) => name === method).map(([, first]) => first);
  return {
    /** A client the compositor announces. */
    announces: (appId: string) => {
      act(() => {
        fake.appear(appId, { title: appId });
      });
    },
    get closed() {
      return called("browser.close");
    },
    domicile: fake.domicile,
    fake,
    /** The window the compositor says has the keyboard. */
    focuses: (appId: string | undefined) => {
      act(() => {
        fake.set({ windows: { focused: appId } });
      });
    },
    /** Sends the engine's list of the desk's browser windows. */
    lists: (windows: readonly BrowserWindow[]) => {
      act(() => {
        fake.set({ browser: { windows } });
      });
    },
    get locks() {
      return called("session.lock");
    },
    get opened() {
      return called("browser.open");
    },
    get openedPrivately() {
      return called("browser.openPrivate");
    },
    /** The calls asking for a screenshot. */
    get screenshots() {
      return fake.calls.filter(([name]) => name === "capture.screenshot");
    },
    get spawned() {
      return called("processes.launch");
    },
  };
};

const desktop = (
  displays: readonly Display[] | undefined,
  floating: FloatingOptions = [],
) => {
  const host = client();
  const rules = floatingRulesSchema.parse(floating);
  const view = renderHook(() => useWindows(host.domicile, displays, rules));
  return { ...view, host };
};

describe("the desktop", () => {
  it("asks the compositor to sync frames, since its windows render them", () => {
    const { host } = desktop([LEFT]);

    expect(host.fake.calls).toContainEqual(["windows.syncFrames"]);
  });

  it("shows each window at the synced frame the host lists", () => {
    const { host, result } = desktop([LEFT]);
    host.announces("kitty");

    act(() => {
      host.fake.change("kitty", { frame: 2 });
    });

    expect(result.current.windows).toMatchObject([{ syncedFrame: 2 }]);
  });

  it("is reduced from the compositor's events", () => {
    const { host, result } = desktop([LEFT, RIGHT]);

    host.announces("kitty");

    expect(result.current.windows.map(({ id }) => id)).toEqual([
      appWindowId("kitty"),
    ]);
  });

  it("is reduced from what the host lists, whole", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.announces("kitty");
    host.announces("foot");

    act(() => {
      host.fake.close("kitty");
    });

    expect(result.current.windows.map(({ id }) => id)).toEqual([
      appWindowId("foot"),
    ]);
  });

  it("floats a window a floating rule names", () => {
    const { host, result } = desktop([LEFT], [{ app: "pinentry" }]);

    act(() => {
      host.fake.appear("pin", {
        desktopId: "pinentry-qt",
        height: 300,
        width: 400,
      });
    });

    expect(
      workspaceOn(result.current, "left").floats.map(({ width }) => width),
    ).toEqual([400 + 2 * EDGE]);
  });

  it("follows the keyboard where the host says it is", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.announces("kitty");
    host.announces("foot");

    host.focuses("kitty");
    expect(result.current.focusedId).toBe(appWindowId("kitty"));

    host.focuses(undefined);
    expect(result.current.focusedId).toBeUndefined();
  });

  it("stays on a workspace switched to after the compositor's first word gave the chrome the keyboard", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.announces("kitty");
    host.focuses(undefined);
    act(() => {
      result.current.act(WindowAction.WorkspaceSelected("2"));
    });

    // The grant of the shell's own ask for kitty, landing late.
    host.focuses("kitty");

    expect(currentHere(result.current)).toBe("2");
  });

  it("leaves the user's keyboard where it is when a window an agent holds asks for it", () => {
    const { host, result } = desktop([LEFT]);
    host.announces("kitty");
    host.announces("foot");
    act(() => {
      host.fake.set({
        seats: {
          list: [
            {
              asking: undefined,
              focused: "kitty",
              holds: ["kitty"],
              id: "agent-3",
              name: "Claude Code",
              pointer: undefined,
              taken: [],
            },
          ],
        },
      });
    });

    act(() => {
      host.fake.emit("windows.focusrequest", "kitty");
    });

    expect(activeIdOf(result.current)).toBe(appWindowId("foot"));
  });

  it("takes up the screens the host describes", () => {
    const { result } = desktop([LEFT, RIGHT]);

    expect(
      result.current.screens.map(({ box, name }) => ({ box, name })),
    ).toEqual([
      { box: { height: 1080, width: 1920, x: 0, y: 0 }, name: "left" },
      { box: { height: 1080, width: 1920, x: 1920, y: 0 }, name: "right" },
    ]);
  });
});

describe("a client's window requests", () => {
  /** `host` with something listening, and what says a client's request. */
  const listening = (host: ReturnType<typeof client>) => {
    const requests = fakeListening<WindowRequest>();
    host.fake.answer("windows.requests", requests.answer);
    return async (request: WindowRequest) => {
      await act(async () => {
        requests.say(request);
        await Bun.sleep(0);
      });
    };
  };

  it("fill the screen while the client asks for fullscreen", async () => {
    const { host, result } = desktop([LEFT]);
    host.announces("mpv");
    const asks = listening(host);

    await asks(WindowRequest.Fullscreen("mpv", undefined));
    expect(workspaceOn(result.current, "left").fullscreen?.id).toBe(
      appWindowId("mpv"),
    );

    await asks(WindowRequest.Unfullscreen("mpv"));
    expect(workspaceOn(result.current, "left").fullscreen).toBeUndefined();
  });

  it("keeps a client on its requested display after leaving fullscreen", async () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.announces("recorder");
    host.announces("witness");
    const asks = listening(host);

    await asks(WindowRequest.Fullscreen("recorder", "right"));
    expect(workspaceOn(result.current, "right").fullscreen?.id).toBe(
      appWindowId("recorder"),
    );
    expect(windowsOn(workspaceOn(result.current, "left"))).toEqual([
      appWindowId("witness"),
    ]);

    const tiling = workspaceOn(result.current, "right").tiling;
    await asks(WindowRequest.Fullscreen("recorder", "right"));
    expect(workspaceOn(result.current, "right").tiling).toBe(tiling);

    await asks(WindowRequest.Unfullscreen("recorder"));
    expect(workspaceOn(result.current, "right").fullscreen).toBeUndefined();
    expect(windowsOn(workspaceOn(result.current, "right"))).toEqual([
      appWindowId("recorder"),
    ]);
  });

  it("fullscreens a client where it is when its requested display is gone", async () => {
    const { host, result } = desktop([LEFT]);
    host.announces("recorder");
    const asks = listening(host);

    await asks(WindowRequest.Fullscreen("recorder", "right"));
    expect(workspaceOn(result.current, "left").fullscreen?.id).toBe(
      appWindowId("recorder"),
    );
  });

  it("leave a tiled window as it is when the client asks to maximize", async () => {
    const { host, result } = desktop([LEFT]);
    host.announces("gedit");
    const asks = listening(host);
    const before = result.current;

    await asks(WindowRequest.Maximize("gedit"));

    expect(result.current.workspaces).toBe(before.workspaces);
  });

  const PRESS = { button: 0, clientX: 40, clientY: 12, pointerId: 3 };

  it("hand a move to the window's grab with the press still held", async () => {
    const { host, result } = desktop([LEFT]);
    host.announces("gedit");
    const asks = listening(host);
    fireEvent.pointerDown(document, PRESS);

    await asks(WindowRequest.Move("gedit"));
    expect(result.current.handed).toEqual({
      press: PRESS,
      resizes: false,
      window: appWindowId("gedit"),
    });

    act(() => {
      fireEvent.pointerUp(document, { pointerId: 3 });
    });
    expect(result.current.handed).toBeUndefined();
  });

  it("hand a resize as a resize", async () => {
    const { host, result } = desktop([LEFT]);
    host.announces("gedit");
    const asks = listening(host);
    fireEvent.pointerDown(document, PRESS);

    await asks(WindowRequest.Resize("gedit", ResizeEdge.BottomRight));

    expect(result.current.handed?.resizes).toBe(true);
  });

  it("drop a move asked for after the press ended", async () => {
    const { host, result } = desktop([LEFT]);
    host.announces("gedit");
    const asks = listening(host);
    fireEvent.pointerDown(document, PRESS);
    fireEvent.pointerUp(document, { pointerId: 3 });

    await asks(WindowRequest.Move("gedit"));

    expect(result.current.handed).toBeUndefined();
  });
});

describe("the desk's browser windows", () => {
  const EXAMPLE = fakeBrowserWindow("1", "https://example.com/", {
    profile: "default",
  });

  it("runs the domicile command a tab strip's control names", () => {
    const { host, result } = desktop([LEFT]);
    host.lists([EXAMPLE]);

    act(() => {
      result.current.act(
        WindowAction.NewTabRun(browserWindowId("1"), [
          "open",
          "file:///start.html",
        ]),
      );
    });

    expect(host.spawned).toEqual([["domicile", "open", "file:///start.html"]]);
  });

  it("leave the user's keyboard where it is when one an agent holds asks for it", () => {
    // A page an agent drives asks to be in front when the agent focuses a
    // field in it.
    const { host, result } = desktop([LEFT]);
    host.lists([EXAMPLE]);
    host.announces("kitty");
    act(() => {
      host.fake.set({
        seats: {
          list: [
            {
              asking: undefined,
              focused: "1",
              holds: ["1"],
              id: "agent-3",
              name: "Claude Code",
              pointer: undefined,
              taken: [],
            },
          ],
        },
      });
    });

    act(() => {
      result.current.act(WindowAction.FocusRequested(browserWindowId("1")));
    });

    expect(activeIdOf(result.current)).toBe(appWindowId("kitty"));
  });

  describe("opened by the page of one an agent used", () => {
    /** Kitty focused on workspace 1, and an agent's window on its own. */
    const beside = (seat: { holds: string[]; taken: string[] }) => {
      const view = desktop([LEFT]);
      view.host.announces("kitty");
      act(() => {
        view.host.fake.set({
          seats: {
            list: [
              {
                asking: undefined,
                focused: undefined,
                id: "agent-3",
                name: "Claude Code",
                pointer: undefined,
                ...seat,
              },
            ],
          },
        });
      });
      view.host.lists([{ ...EXAMPLE, agent: "agent-3" }]);
      view.host.lists([
        { ...EXAMPLE, agent: "agent-3" },
        { ...EXAMPLE, id: "2", opener: "1" },
      ]);
      return view.result;
    };

    it("open for the agent holding it, off the user's workspace", () => {
      const result = beside({ holds: ["1"], taken: [] });

      expect(windowsOn(workspaceOn(result.current, "left"))).toEqual([
        appWindowId("kitty"),
      ]);
      expect(activeIdOf(result.current)).toBe(appWindowId("kitty"));
    });

    it("open for the user once they took it over", () => {
      const result = beside({ holds: [], taken: ["1"] });

      expect(windowsOn(workspaceOn(result.current, "left"))).toEqual([
        appWindowId("kitty"),
        browserWindowId("2"),
      ]);
      expect(activeIdOf(result.current)).toBe(browserWindowId("2"));
    });
  });

  it("are drawn as the engine lists them", () => {
    // `domicile open`, a page's target="_blank" and the bar's `+` each
    // reach the shell as a window the engine opened and listed.
    const { host, result } = desktop([LEFT, RIGHT]);

    host.lists([EXAMPLE]);

    expect(result.current.windows).toContainEqual(
      expect.objectContaining({ url: "https://example.com/" }),
    );
  });

  it("are asked for, because the engine opens them", () => {
    const { host, result } = desktop([LEFT, RIGHT]);

    act(() => {
      result.current.act(
        WindowAction.BrowserOpened("https://example.com/", false),
      );
    });

    expect(host.opened).toEqual(["https://example.com/"]);
  });

  it("are asked for privately, for a private window", () => {
    const { host, result } = desktop([LEFT, RIGHT]);

    act(() => {
      result.current.act(
        WindowAction.BrowserOpened("https://example.com/", true),
      );
    });

    expect(host.openedPrivately).toEqual(["https://example.com/"]);
    expect(host.opened).toEqual([]);
  });

  it("come back where they closed from on `reopen`", async () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    act(() => {
      host.fake.openBrowser(EXAMPLE.url);
      host.fake.openBrowser(EXAMPLE.url);
      host.fake.openBrowser(EXAMPLE.url);
    });
    act(() => {
      host.fake.closeBrowser("2");
    });
    act(() => {
      result.current.act(WindowAction.WorkspaceSelected("4"));
    });

    await act(async () => {
      result.current.act(WindowAction.WindowReopened());
      await Promise.resolve();
    });

    expect(host.fake.calls).toContainEqual(["browser.restoreClosed", "2"]);
    expect(currentHere(result.current)).toBe("1");
    expect(windowsOn(workspaceOn(result.current, "left"))).toEqual([
      browserWindowId("1"),
      browserWindowId("4"),
      browserWindowId("3"),
    ]);
    expect(result.current.closed).toEqual([]);
  });

  it("pass over one the engine kept nothing of on `reopen`", async () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    act(() => {
      host.fake.openBrowser(EXAMPLE.url);
      host.fake.openBrowser(EXAMPLE.url);
    });
    act(() => {
      host.fake.closeBrowser("2");
    });
    act(() => {
      host.fake.closeBrowser("1");
    });
    // Restored by another shell, so the engine keeps nothing of it now.
    host.fake.answer("browser.restoreClosed", (id) =>
      id === "1" ? undefined : "3",
    );

    await act(async () => {
      result.current.act(WindowAction.WindowReopened());
      for (let tick = 0; tick < 4; tick += 1) {
        await Promise.resolve();
      }
    });

    expect(
      host.fake.calls.filter(([name]) => name === "browser.restoreClosed"),
    ).toEqual([
      ["browser.restoreClosed", "1"],
      ["browser.restoreClosed", "2"],
    ]);
    expect(result.current.closed).toEqual([]);
  });

  it("take one each on two presses before the desk redraws", async () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    act(() => {
      host.fake.openBrowser(EXAMPLE.url);
      host.fake.openBrowser(EXAMPLE.url);
    });
    act(() => {
      host.fake.closeBrowser("2");
    });
    act(() => {
      host.fake.closeBrowser("1");
    });

    await act(async () => {
      result.current.act(WindowAction.WindowReopened());
      result.current.act(WindowAction.WindowReopened());
      await Promise.resolve();
    });

    expect(
      host.fake.calls.filter(([name]) => name === "browser.restoreClosed"),
    ).toEqual([
      ["browser.restoreClosed", "1"],
      ["browser.restoreClosed", "2"],
    ]);
    expect(result.current.closed).toEqual([]);
  });

  it("are asked to close, because the engine closes them", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.lists([EXAMPLE]);

    act(() => {
      result.current.act(
        WindowAction.WindowClosed(browserWindowId("1"), undefined),
      );
    });

    expect(host.closed).toEqual(["1"]);
  });
});

describe("a command", () => {
  it("is run", () => {
    const { result } = desktop([LEFT, RIGHT]);

    act(() => {
      result.current.act(WindowAction.WorkspaceSelected("4"));
    });

    expect(currentHere(result.current)).toBe("4");
  });

  it("is run by one function for the desktop's life", () => {
    // Listeners that run commands, such as the pointer's, are added once.
    const { host, result } = desktop([LEFT, RIGHT]);
    const { act: run } = result.current;

    host.announces("kitty");

    expect(result.current.act).toBe(run);
  });

  it("kills the window being worked in now, not when the function was made", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    const { act: run } = result.current;
    host.announces("kitty");
    host.announces("foot");

    act(() => {
      run(WindowAction.WindowKilled());
    });

    expect(
      host.fake.calls
        .filter(([name]) => name === "windows.close")
        .map(([, appId]) => appId),
    ).toEqual(["foot"]);
  });

  it("kills nothing while the overview is open", () => {
    // The overview is for picking; its keys do nothing else.
    const { host, result } = desktop([LEFT, RIGHT]);
    host.announces("kitty");

    act(() => {
      result.current.act(WindowAction.OverviewToggled());
    });
    act(() => {
      result.current.act(WindowAction.WindowKilled());
    });

    expect(
      host.fake.calls.filter(([name]) => name === "windows.close"),
    ).toEqual([]);
  });

  it("kills every window in the group `focus parent` selected", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.announces("kitty");
    host.announces("foot");

    act(() => {
      result.current.act(WindowAction.ParentFocused());
    });
    act(() => {
      result.current.act(WindowAction.WindowKilled());
    });

    expect(
      host.fake.calls
        .filter(([name]) => name === "windows.close")
        .map(([, appId]) => appId),
    ).toEqual(["kitty", "foot"]);
  });

  it("closes every window in a group closed from its tab", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.announces("kitty");
    host.announces("foot");

    act(() => {
      result.current.act(
        WindowAction.GroupClosed({ id: appWindowId("foot"), up: 1 }, undefined),
      );
    });

    expect(
      host.fake.calls
        .filter(([name]) => name === "windows.close")
        .map(([, appId]) => appId),
    ).toEqual(["kitty", "foot"]);
  });

  it("kills the window a command names, not the one being worked in", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.announces("kitty");
    host.announces("foot");

    act(() => {
      result.current.act(
        windowActedOn(appWindowId("kitty"), WindowAction.WindowKilled()),
      );
    });

    expect(
      host.fake.calls
        .filter(([name]) => name === "windows.close")
        .map(([, appId]) => appId),
    ).toEqual(["kitty"]);
  });

  it("kills the window a command names while the overview is open", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.announces("kitty");

    act(() => {
      result.current.act(WindowAction.OverviewToggled());
    });
    act(() => {
      result.current.act(
        windowActedOn(appWindowId("kitty"), WindowAction.WindowKilled()),
      );
    });

    expect(
      host.fake.calls.filter(([name]) => name === "windows.close"),
    ).toEqual([["windows.close", "kitty"]]);
  });

  it("opens a browser window at a link dropped on a tab strip", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.announces("kitty");

    act(() => {
      result.current.act(
        WindowAction.TabDropped(
          { id: appWindowId("kitty"), up: 0 },
          Direction.Right,
          "https://dropped.example/",
        ),
      );
    });

    expect(host.opened).toEqual(["https://dropped.example/"]);
  });

  it("duplicates a tab in its own profile and storage", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.lists([
      fakeBrowserWindow("1", "https://example.com/", {
        partition: "persist:own",
        profile: "work",
      }),
      fakeBrowserWindow("2", "https://example.org/", { profile: "default" }),
    ]);

    act(() => {
      result.current.act(
        WindowAction.TabDuplicated(browserWindowId("1"), Direction.Right),
      );
    });
    act(() => {
      result.current.act(
        WindowAction.TabDuplicated(browserWindowId("2"), Direction.Right),
      );
    });

    expect(host.fake.calls.filter(([name]) => name === "browser.open")).toEqual(
      [
        [
          "browser.open",
          "https://example.com/",
          { partition: "persist:own", profile: "work" },
        ],
        ["browser.open", "https://example.org/", { profile: "default" }],
      ],
    );
  });

  it("opens a link dragged from a private window privately", () => {
    const { host, result } = desktop([LEFT, RIGHT]);
    host.announces("kitty");
    host.lists([
      fakeBrowserWindow("1", "https://example.com/", {
        isPrivate: true,
        profile: "default",
      }),
    ]);

    act(() => {
      result.current.act(
        WindowAction.TabDropped(
          { id: appWindowId("kitty"), up: 0 },
          Direction.Right,
          "https://dropped.example/",
        ),
      );
    });

    expect(host.openedPrivately).toEqual(["https://dropped.example/"]);
    expect(host.opened).toEqual([]);
  });

  describe("the terminal key", () => {
    /** Press it on a desk whose config names `argv`, if anything. */
    const pressed = async (argv?: string[]) => {
      const { host, result } = desktop([LEFT, RIGHT]);
      act(() => {
        result.current.act(WindowAction.TerminalOpened());
      });
      await act(async () => {
        host.fake.answer("apps.terminal", () =>
          Ok(argv === undefined ? None() : Some(argv)),
        );
        await Bun.sleep(0);
      });
      return host.spawned;
    };

    it("launches the terminal the desk's config names", async () => {
      expect(await pressed(["foot", "--server"])).toEqual([
        ["foot", "--server"],
      ]);
    });

    it("launches nothing when the config names none", async () => {
      expect(await pressed()).toEqual([]);
    });
  });

  it("asks the compositor to lock the desk", () => {
    const { host, result } = desktop([LEFT, RIGHT]);

    act(() => {
      result.current.act(WindowAction.DeskLocked());
    });

    expect(host.locks).toHaveLength(1);
  });

  it("asks the compositor for a screenshot through the shell's dialog", () => {
    const { host, result } = desktop([LEFT, RIGHT]);

    act(() => {
      result.current.act(WindowAction.ScreenshotTaken());
    });

    expect(host.screenshots).toEqual([["capture.screenshot"]]);
  });

  describe("a screenshot that fails", () => {
    /** The notifications sent once the screenshot answers `error`. */
    const notified = async (error: SystemError) => {
      const { host, result } = desktop([LEFT, RIGHT]);
      host.fake.answer("capture.screenshot", () => Err(error));
      await act(async () => {
        result.current.act(WindowAction.ScreenshotTaken());
        await Bun.sleep(0);
      });
      return host.fake.calls
        .filter((call) => call[0] === "dbus.call")
        .filter(([, request]) => request.member === "Notify")
        .map(([, request]) => request.body);
    };

    it("says nothing when the user dismissed the dialog", async () => {
      expect(
        await notified({
          kind: SystemErrorKind.Canceled,
          message: "dismissed",
        }),
      ).toEqual([]);
    });

    it("tells the user why", async () => {
      expect(
        await notified({
          kind: SystemErrorKind.Other,
          message: "No space left on device",
        }),
      ).toEqual([
        [
          "Domicile",
          0,
          "dialog-error",
          "Your screenshot wasn't saved",
          "No space left on device",
          [],
          {},
          -1,
        ],
      ]);
    });
  });

  describe("searching the clipboard", () => {
    const searched = (copied: readonly string[], onClipboard = true) => {
      const { host, result } = desktop([LEFT, RIGHT]);
      act(() => {
        host.fake.set({
          clipboard: {
            entries: copied.map((preview, at) => ({
              current: onClipboard && at === 0,
              id: at,
              image: false,
              preview,
              thumbnail: undefined,
            })),
          },
        });
      });

      act(() => {
        result.current.act(WindowAction.ClipboardSearched());
      });

      return host.opened;
    };

    it("opens the newest copy as a site when it is a URL", () => {
      expect(searched(["example.com/page", "older words"])).toEqual([
        "https://example.com/page",
      ]);
    });

    it("searches Google for the newest copy otherwise", () => {
      expect(searched(["hello world", "example.com"])).toEqual([
        "https://google.com/search?q=hello%20world",
      ]);
    });

    it("opens nothing when nothing was copied", () => {
      expect(searched([])).toEqual([]);
    });

    it("opens nothing after the copy on the clipboard was removed", () => {
      expect(searched(["hello world"], false)).toEqual([]);
    });

    it("opens a private window from a private one", () => {
      const { host, result } = desktop([LEFT, RIGHT]);
      host.lists([
        fakeBrowserWindow("1", "https://example.com/", {
          isPrivate: true,
          profile: "default",
        }),
      ]);
      act(() => {
        host.fake.set({
          clipboard: {
            entries: [
              {
                current: true,
                id: 0,
                image: false,
                preview: "hello world",
                thumbnail: undefined,
              },
            ],
          },
        });
      });

      act(() => {
        result.current.act(WindowAction.ClipboardSearched());
      });

      expect(host.openedPrivately).toEqual([
        "https://google.com/search?q=hello%20world",
      ]);
      expect(host.opened).toEqual([]);
    });
  });

  it("hides a background app's window when closed, and closes others", () => {
    const host = client();
    const rules = floatingRulesSchema.parse([]);
    // Constants, as a shell holds them: a new array each render re-lists.
    const DISPLAYS = [LEFT];
    const BACKGROUND = ["messages"];
    const { result } = renderHook(() =>
      useWindows(host.domicile, DISPLAYS, rules, BACKGROUND),
    );
    const window = fakeBrowserWindow("1", "https://messages.example/", {
      appId: "messages",
      isApp: true,
      profile: "default",
    });
    host.lists([window, { ...window, appId: "", id: "2", isApp: false }]);

    act(() => {
      result.current.act(WindowAction.WindowClosed("browser:1", undefined));
      result.current.act(WindowAction.WindowClosed("browser:2", undefined));
    });

    expect(host.closed).toEqual(["2"]);
  });

  it("runs the command of an application the launcher chose", () => {
    const { host, result } = desktop([LEFT, RIGHT]);

    act(() => {
      result.current.act(WindowAction.AppLaunched(["gedit", "--new-window"]));
    });

    expect(host.spawned).toEqual([["gedit", "--new-window"]]);
  });

  it("opens a file the launcher chose with what opens it", () => {
    const host = client();
    const displays = [LEFT, RIGHT];
    const rules = floatingRulesSchema.parse([]);
    const { result } = renderHook(() =>
      useWindows(host.domicile, displays, rules),
    );

    act(() => {
      result.current.act(WindowAction.FileOpened("Notes/today.txt"));
    });

    expect(result.current.launcherOpen).toBe(false);
    expect(host.spawned).toEqual([["xdg-open", "./Notes/today.txt"]]);
  });

  it("opens a window on the screen the keyboard is on", () => {
    // End to end: focus moves to the second screen, and a new client is laid
    // out there.
    const { host, result } = desktop([LEFT, RIGHT]);

    act(() => {
      result.current.act(WindowAction.WorkspaceSelected("2"));
    });
    host.announces("kitty");

    expect(result.current.focused).toBe("right");
    expect(windowsOn(workspaceOn(result.current, "right"))).toEqual([
      appWindowId("kitty"),
    ]);
  });
});
