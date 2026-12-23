import { describe, expect, it } from "bun:test";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import { KeyAction } from "@domicile-desktop/sdk/key-action";
import type { ShellKeybindings } from "@domicile-desktop/sdk/own-keybindings";
import { act, renderHook } from "@testing-library/react";
import { useEffect, useState } from "react";

import { Direction } from "../direction";
import type { WindowAction as Action } from "../window-state";
import { WindowAction, windowActedOn } from "../window-state";
import { MediaKey } from "./media-key";
import { Query } from "./query";
import { useKeybindings } from "./useKeybindings";

/** A sample of manganese's bindings. */
const KEYS: ShellKeybindings = {
  keybindings: {
    "Meta+l": KeyAction.SendShell(["focus", "right"]),
    "Meta+o": KeyAction.SendShell(["overview"]),
    "Meta+Return": KeyAction.SendShell(["terminal"]),
    "Meta+r": KeyAction.Mode("resize"),
    "Meta+Shift+l": KeyAction.SendShell(["move", "right"]),
    "Meta+space": KeyAction.SendShell(["launcher"]),
    "Meta+t": KeyAction.SendShell(["get-tree"]),
    "Meta+v": KeyAction.SendShell(["clipboard"]),
    "Meta+x": KeyAction.SendShell(["teleport"]),
    Print: KeyAction.SendShell(["screenshot"]),
    "swipe:4:down": KeyAction.SendShell(["layer", "down"]),
    "swipe:4:up": KeyAction.SendShell(["layer", "up"]),
    XF86AudioRaiseVolume: KeyAction.SendShell(["volume", "up"]),
  },
  modes: {
    resize: { "Meta+l": KeyAction.SendShell(["resize", "grow", "right"]) },
  },
};

/** A fake host whose chord presses and `send-shell` commands a test sends. */
const client = () => {
  const fake = new FakeDomicileHost();
  /** The id of the system call the hook made, and what it asked. */
  const called = (call: string): readonly { id: number; request: object }[] =>
    fake.calls
      .filter(([name]) => name === "callSystem")
      .map(([, id, request]) => ({
        id: Number(id),
        request: JSON.parse(String(request)),
      }))
      .filter(({ request }) => request.call === call);
  const says = (id: number, line: object) =>
    act(() => {
      fake.dispatch("system", { data: JSON.stringify({ id, ...line }) });
      return Promise.resolve();
    });
  return {
    /** The hook's answers to the commands sent it. */
    answers: () => called("answer_shell_command").map(({ request }) => request),
    domicile: fake.domicile,
    presses: (chord: string) => {
      act(() => {
        fake.dispatch("shortcut", { chord });
      });
    },
    /** Send `command` as `domicile send-shell` does. */
    sends: async (
      command: string,
      {
        agent,
        window,
      }: { agent?: string | undefined; window?: string | undefined },
    ) => {
      const [hearing] = called("shell_commands");
      if (hearing === undefined) {
        throw new Error("the hook hears no commands");
      } else {
        await says(hearing.id, {
          reply: { kind: "started" },
          type: "system_reply",
        });
        await says(hearing.id, {
          event: {
            agent,
            command: command.split(" "),
            kind: "shell_command",
            sent: 4,
            window,
          },
          type: "system_event",
        });
      }
    },
  };
};

/** Render the hook over a fake host. */
const bound = (launcherOpen = false, overviewOpen = false) => {
  const { answers, domicile, presses, sends } = client();
  const acted: Action[] = [];
  const modes: string[] = [];
  const reported: string[] = [];
  const asked: Query[] = [];
  const { rerender } = renderHook(
    ({ mode }: { mode: string }) => {
      useKeybindings({
        answer: (query) => {
          asked.push(query);
          return "{}";
        },
        domicile,
        keybindings: KEYS,
        launcherOpen,
        mode,
        onAction: (action) => {
          acted.push(action);
        },
        onModeChanged: (entered) => {
          modes.push(entered);
        },
        overviewOpen,
        report: (error) => {
          reported.push(error);
        },
        windowNamed: (name) => (name === "app-3" ? "app:app-3" : undefined),
      });
    },
    { initialProps: { mode: "default" } },
  );
  return {
    acted,
    answers,
    asked,
    modes,
    presses,
    reported,
    rerender,
    sends,
  };
};

describe("useKeybindings", () => {
  it("does what a `send-shell` binding says", () => {
    const { acted, presses } = bound();

    presses("Meta+l");

    expect(acted).toStrictEqual([WindowAction.FocusStepped(Direction.Right)]);
  });

  // The browser sends the next key to whichever window has the keyboard once
  // the press is handled.
  it("has run an action's effects by the time the press returns", () => {
    const fake = new FakeDomicileHost();
    const effects: string[] = [];
    renderHook(() => {
      const [focused, setFocused] = useState("none");
      useEffect(() => {
        effects.push(focused);
      }, [focused]);
      useKeybindings({
        answer: () => "{}",
        domicile: fake.domicile,
        keybindings: KEYS,
        launcherOpen: false,
        mode: "default",
        onAction: () => {
          setFocused("right");
        },
        onModeChanged: () => undefined,
        overviewOpen: false,
        windowNamed: () => undefined,
      });
    });

    act(() => {
      fake.dispatch("shortcut", { chord: "Meta+l" });
      expect(effects.at(-1)).toBe("right");
    });
  });

  it("answers only the launcher's own key and Print while it is up", () => {
    // The launcher is modal, so keys must not act on windows behind it. A
    // screenshot acts on none, and is how the launcher is shot.
    const { acted, presses } = bound(true);

    presses("Meta+l");
    presses("Print");
    presses("Meta+space");

    expect(acted).toStrictEqual([
      WindowAction.ScreenshotTaken(),
      WindowAction.LauncherToggled(),
    ]);
  });

  it("answers only the overview's own keys while it is up, and the hardware keys", () => {
    // The overview is for picking a workspace: a key that opens a window or
    // works one behind it would act on a desk the user cannot see.
    const { acted, presses } = bound(false, true);

    presses("Meta+Return");
    presses("Meta+l");
    presses("Shift+Meta+l");
    presses("XF86AudioRaiseVolume");
    presses("Meta+v");
    presses("Meta+o");
    presses("swipe:4:up");
    presses("swipe:4:down");

    expect(acted).toStrictEqual([
      WindowAction.FocusStepped(Direction.Right),
      WindowAction.WindowStepped(Direction.Right),
      WindowAction.MediaKeyPressed(MediaKey.VolumeUp),
      WindowAction.ClipboardToggled(),
      WindowAction.OverviewToggled(),
      WindowAction.LayerRaised(),
      WindowAction.LayerLowered(),
    ]);
  });

  it("says which command it does not know, and does nothing", () => {
    const { acted, reported, presses } = bound();

    presses("Meta+x");

    expect(acted).toStrictEqual([]);
    expect(reported).toStrictEqual(["manganese: no command `teleport`"]);
  });

  it("answers a query without acting, even over the launcher", () => {
    const { acted, asked, presses, reported } = bound(true);

    presses("Meta+t");

    expect(asked).toStrictEqual([Query.Tree]);
    expect(acted).toStrictEqual([]);
    expect(reported).toStrictEqual([]);
  });

  it("says when a key enters a mode", () => {
    const { modes, presses } = bound();

    presses("Meta+r");

    expect(modes).toStrictEqual(["resize"]);
  });

  it("reads the keys in the mode the desktop is in", () => {
    // Another page may have entered the mode.
    const { acted, modes, rerender, presses } = bound();

    rerender({ mode: "resize" });
    presses("Meta+l");

    expect(acted).toStrictEqual([WindowAction.WindowGrown(Direction.Right)]);
    expect(modes).toStrictEqual([]);
  });

  describe("a command sent to a window", () => {
    it("runs on that window, even over the launcher and the overview", async () => {
      const { acted, answers, sends } = bound(true, true);

      await sends("kill", { window: "app-3" });

      expect(acted).toStrictEqual([
        windowActedOn("app:app-3", WindowAction.WindowKilled()),
      ]);
      expect(answers()).toStrictEqual([
        { call: "answer_shell_command", sent: 4 },
      ]);
    });

    it.each([undefined, "agent-3"])(
      "is refused for a window no workspace holds, sent by %p",
      async (agent) => {
        // Run on the focus instead, it would close the user's own window.
        const { acted, answers, sends } = bound();

        await sends("kill", { agent, window: "app-9" });

        expect(acted).toStrictEqual([]);
        expect(answers()).toStrictEqual([
          {
            call: "answer_shell_command",
            refused: "manganese: no workspace holds window app-9",
            sent: 4,
          },
        ]);
      },
    );
  });

  describe("an agent's command", () => {
    it("picks the agent's own workspace, not the user's", async () => {
      const { acted, sends } = bound();

      await sends("workspace 7", { agent: "agent-3" });

      expect(acted).toStrictEqual([
        WindowAction.AgentWorkspaceChosen("agent-3", "7"),
      ]);
    });

    it("runs on the window it names", async () => {
      const { acted, sends } = bound();

      await sends("floating toggle", { agent: "agent-3", window: "app-3" });

      expect(acted).toStrictEqual([
        windowActedOn("app:app-3", WindowAction.FloatToggled()),
      ]);
    });

    it("never runs on the user's focus when it names no window", async () => {
      const { acted, answers, sends } = bound();

      await sends("kill", { agent: "agent-3" });

      expect(acted).toStrictEqual([]);
      expect(answers()).toStrictEqual([
        {
          call: "answer_shell_command",
          refused:
            "manganese: your seat's keyboard is in no window: name one with --window, or focus_window one first",
          sent: 4,
        },
      ]);
    });
  });
});
