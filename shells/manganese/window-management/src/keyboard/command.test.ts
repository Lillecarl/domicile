import { describe, expect, it } from "bun:test";
import { Err, Ok } from "@cprussin/option-result";
import { InhibitorAction } from "@domicile-desktop/sdk/inhibitor-action";
import { KeymapChoice } from "@domicile-desktop/sdk/keymap-choice";

import { AddressBarChange } from "../address-bar-change";
import { Axis, Direction } from "../direction";
import { Layout } from "../tree/node";
import type { WindowAction as Action } from "../window-state";
import {
  ON_A_WINDOW,
  WindowAction,
  WindowActionKind,
  WORKSPACES,
  windowActedOn,
} from "../window-state";
import {
  COMMAND_HELP,
  completeCommand,
  parseAgentCommand,
  parseCommand,
  parseWindowCommand,
} from "./command";
import { MediaKey } from "./media-key";

/** Parse a command as written after `send-shell`. */
const parsing = (command: string) => parseCommand(command.split(" "));

describe("parseCommand", () => {
  it.each<readonly [string, Action]>([
    ["kill", WindowAction.WindowKilled()],
    ["lock", WindowAction.DeskLocked()],
    ["launcher", WindowAction.LauncherToggled()],
    ["launcher !t", WindowAction.LauncherToggled("!t ")],
    ["launcher !p !t", WindowAction.LauncherToggled("!p !t ")],
    ["overview", WindowAction.OverviewToggled()],
    ["clipboard", WindowAction.ClipboardToggled()],
    ["screenshot", WindowAction.ScreenshotTaken()],
    ["dictation start", WindowAction.DictationStarted()],
    ["dictation stop", WindowAction.DictationStopped()],
    ["terminal", WindowAction.TerminalOpened()],
    ["search-clipboard", WindowAction.ClipboardSearched()],
    ["notifications", WindowAction.NotificationsToggled()],
    ["notifications clear", WindowAction.NotificationsCleared()],
    ["idle-inhibitor", WindowAction.IdleInhibitorToggled()],
    ["hints", WindowAction.HintsToggled(false)],
    ["hints window", WindowAction.HintsToggled(true)],
    ["night-light", WindowAction.NightLightToggled()],
    ["tour", WindowAction.TourStarted()],
    ["fill-login", WindowAction.LoginFillToggled()],
    [
      "address-bar toggle",
      WindowAction.AddressBarSwitched(AddressBarChange.Toggle),
    ],
    [
      "address-bar hide",
      WindowAction.AddressBarSwitched(AddressBarChange.Hide),
    ],
    [
      "shortcuts-inhibitor toggle",
      WindowAction.ShortcutsInhibitorSwitched(InhibitorAction.Toggle),
    ],
    [
      "shortcuts-inhibitor deactivate",
      WindowAction.ShortcutsInhibitorSwitched(InhibitorAction.Deactivate),
    ],
    ["volume up", WindowAction.MediaKeyPressed(MediaKey.VolumeUp)],
    ["volume down", WindowAction.MediaKeyPressed(MediaKey.VolumeDown)],
    ["volume mute", WindowAction.MediaKeyPressed(MediaKey.VolumeMute)],
    ["mic mute", WindowAction.MediaKeyPressed(MediaKey.MicMute)],
    ["brightness up", WindowAction.MediaKeyPressed(MediaKey.BrightnessUp)],
    ["brightness down", WindowAction.MediaKeyPressed(MediaKey.BrightnessDown)],
    ["player play-pause", WindowAction.MediaKeyPressed(MediaKey.PlayPause)],
    ["player stop", WindowAction.MediaKeyPressed(MediaKey.Stop)],
    ["player next", WindowAction.MediaKeyPressed(MediaKey.NextTrack)],
    ["player previous", WindowAction.MediaKeyPressed(MediaKey.PreviousTrack)],
    ["focus left", WindowAction.FocusStepped(Direction.Left)],
    ["focus right", WindowAction.FocusStepped(Direction.Right)],
    ["focus up", WindowAction.FocusStepped(Direction.Up)],
    ["focus down", WindowAction.FocusStepped(Direction.Down)],
    ["focus parent", WindowAction.ParentFocused()],
    ["focus child", WindowAction.ChildFocused()],
    ["focus mode_toggle", WindowAction.ModeSwapped()],
    ["move left", WindowAction.WindowStepped(Direction.Left)],
    ["move down", WindowAction.WindowStepped(Direction.Down)],
    ["move scratchpad", WindowAction.WindowSentToScratchpad()],
    [
      "move container to workspace 10",
      WindowAction.WindowSentToWorkspace("10"),
    ],
    ["split h", WindowAction.ContainerSplit(Axis.Horizontal)],
    ["split v", WindowAction.ContainerSplit(Axis.Vertical)],
    ["splith", WindowAction.ContainerSplit(Axis.Horizontal)],
    ["splitv", WindowAction.ContainerSplit(Axis.Vertical)],
    ["layout stacking", WindowAction.LayoutSet(Layout.Stacking)],
    ["layout tabbed", WindowAction.LayoutSet(Layout.Tabbed)],
    ["layout toggle split", WindowAction.SplitToggled()],
    ["group", WindowAction.TabSubgrouped()],
    ["fullscreen toggle", WindowAction.FullscreenToggled(false)],
    ["fullscreen toggle global", WindowAction.FullscreenToggled(true)],
    ["floating toggle", WindowAction.FloatToggled()],
    ["scratchpad show", WindowAction.ScratchpadShown()],
    ["scratchpad bring", WindowAction.ScratchpadBrought()],
    ["scratchpad hide", WindowAction.ScratchpadHidden()],
    ["overview show", WindowAction.OverviewShown()],
    ["overview hide", WindowAction.OverviewDismissed()],
    ["layer up", WindowAction.LayerRaised()],
    ["layer down", WindowAction.LayerLowered()],
    ["workspace 1", WindowAction.WorkspaceSelected("1")],
    ["workspace next_on_output", WindowAction.WorkspaceStepped("next")],
    ["workspace prev_on_output", WindowAction.WorkspaceStepped("prev")],
    ["resize grow up", WindowAction.WindowGrown(Direction.Up)],
    ["resize grow right", WindowAction.WindowGrown(Direction.Right)],
    ["keymap next", WindowAction.KeymapSelected(KeymapChoice.Next())],
    ["keymap us", WindowAction.KeymapSelected(KeymapChoice.Named("us"))],
    [
      "keymap us intl",
      WindowAction.KeymapSelected(KeymapChoice.Named("us intl")),
    ],
    [
      "virtual-monitor add",
      WindowAction.VirtualMonitorAdded({ height: 1080, width: 1920 }),
    ],
    [
      "virtual-monitor add 2560x1440",
      WindowAction.VirtualMonitorAdded({ height: 1440, width: 2560 }),
    ],
    ["virtual-monitor remove", WindowAction.VirtualMonitorRemoved()],
  ])("reads `%s` as sway does", (command, action) => {
    expect(parsing(command)).toStrictEqual(Ok(action));
  });

  it("reads the tree after `set-tree`, however its words were split", () => {
    const tree = {
      focusedScreen: undefined,
      scratchpad: [],
      screens: [],
      workspaces: [],
    };

    expect(parsing('set-tree { "workspaces": [] }')).toStrictEqual(
      Ok(WindowAction.TreeLoaded(tree)),
    );
  });

  it("refuses `set-tree` with no tree, or with one it can't read", () => {
    expect(parseCommand(["set-tree"])).toStrictEqual(
      Err(
        "manganese: `set-tree` names no tree; give it what `get-tree` prints",
      ),
    );
    expect(parseCommand(["set-tree", "{}"]).isErr()).toBe(true);
  });

  it("refuses `keymap` with no keymap", () => {
    expect(parseCommand(["keymap"])).toStrictEqual(
      Err("manganese: `keymap` names no keymap"),
    );
  });

  it.each([
    "virtual-monitor",
    "virtual-monitor add big",
    "virtual-monitor add 0x1080",
    "virtual-monitor add 1920x1080 now",
    "virtual-monitor remove now",
  ])("refuses `%s`, saying how to write it", (command) => {
    expect(parsing(command)).toStrictEqual(
      Err(
        `manganese: no command \`${command}\`; write \`virtual-monitor add [<width>x<height>]\` or \`virtual-monitor remove\``,
      ),
    );
  });

  it("leaves `exec` to Domicile, which starts programs for every shell", () => {
    expect(parseCommand(["exec", "kitty"]).isErr()).toBe(true);
  });

  it.each([
    // Unknown verb.
    "teleport",
    // Unknown argument.
    "focus sideways",
    // Extra word.
    "kill now",
  ])("refuses `%s`, naming it", (command) => {
    expect(parsing(command)).toStrictEqual(
      Err(`manganese: no command \`${command}\``),
    );
  });

  it.each([
    "workspace 11",
    "workspace cat-research",
    "move container to workspace cat-research",
  ])("refuses `%s`, naming the workspaces there are", (command) => {
    expect(parsing(command)).toStrictEqual(
      Err(`manganese: no command \`${command}\`; workspaces are named 1 to 10`),
    );
  });
});

/**
 * Every command `usage` describes, with a sample for each `<placeholder>`, each
 * `a|b` alternative and each `[optional]` part.
 */
const commandsOf = (usage: string): string[] =>
  usage
    .split(" ")
    .reduce<string[][]>(
      (commands, word) => {
        const optional = /^\[(.*)\]$/.exec(word);
        const words =
          optional === null
            ? alternativesOf(word)
            : ["", ...alternativesOf(optional[1] ?? "")];
        return commands.flatMap((command) =>
          words.map((each) => (each === "" ? command : [...command, each])),
        );
      },
      [[]],
    )
    .map((words) => words.join(" "));

/** A word's alternatives, with a sample for a placeholder. */
const alternativesOf = (word: string): string[] =>
  word.split("|").map((each) => {
    switch (each) {
      case "<name>":
        return "1";
      case "<argv…>":
        return "foot";
      case "<tree>":
        return '{"workspaces":[]}';
      case "<width>x<height>":
        return "1280x720";
      default:
        return each;
    }
  });

/** `command` parsed as it runs: from an agent, for a command an agent runs on its own desk. */
const running = (command: string, agent: boolean) =>
  agent
    ? parseAgentCommand(command.split(" "), "agent-3", "app:app-3")
    : parsing(command);

/** The actions of the commands an agent runs on its own desk. */
const ON_AN_AGENTS_DESK: ReadonlySet<WindowActionKind> = new Set([
  WindowActionKind.AgentStaysWithUser,
  WindowActionKind.AgentWorkspaceChosen,
]);

describe("COMMAND_HELP", () => {
  it.each(COMMAND_HELP)(
    "describes `$usage`, which parses",
    ({ agent = false, usage }) => {
      for (const command of commandsOf(usage)) {
        expect([command, running(command, agent).isOk()]).toStrictEqual([
          command,
          true,
        ]);
      }
    },
  );

  it.each(COMMAND_HELP)(
    "says whether `$usage` acts on a window, as it runs",
    ({ agent = false, usage, window = false }) => {
      for (const command of commandsOf(usage)) {
        expect([
          command,
          running(command, agent).map(({ kind }) => ON_A_WINDOW.has(kind)),
        ]).toStrictEqual([command, Ok(window)]);
      }
    },
  );

  it.each(COMMAND_HELP)(
    "says whether an agent runs `$usage` on its own desk, as it runs",
    ({ usage, agent = false }) => {
      for (const command of commandsOf(usage)) {
        expect([
          command,
          parseAgentCommand(command.split(" "), "agent-3", "app:app-3").mapOr(
            false,
            ({ kind }) => ON_AN_AGENTS_DESK.has(kind),
          ),
        ]).toStrictEqual([command, agent]);
      }
    },
  );

  it("describes every command manganese runs", () => {
    // A sample of each verb `parseCommand` takes, so a new command needs a
    // line of help before this passes.
    const described = COMMAND_HELP.flatMap(({ usage }) => commandsOf(usage));
    const undescribed = [
      "kill",
      "lock",
      "launcher",
      "overview",
      "overview show",
      "clipboard",
      "screenshot",
      "dictation start",
      "dictation stop",
      "terminal",
      "search-clipboard",
      "notifications",
      "notifications clear",
      "idle-inhibitor",
      "night-light",
      "address-bar show",
      "shortcuts-inhibitor toggle",
      "volume mute",
      "mic mute",
      "brightness up",
      "focus parent",
      "focus mode_toggle",
      "move scratchpad",
      "move container to workspace 1",
      "split h",
      "splitv",
      "layout tabbed",
      "layout toggle split",
      "group",
      "browser pick",
      "fullscreen toggle global",
      "floating toggle",
      "scratchpad show",
      "scratchpad hide",
      "workspace 1",
      "workspace next_on_output",
      "resize grow up",
      "keymap next",
      'set-tree {"workspaces":[]}',
      "virtual-monitor add 1280x720",
      "virtual-monitor remove",
    ].filter((command) => !described.includes(command));

    expect(undescribed).toStrictEqual([]);
  });
});

describe("parseWindowCommand", () => {
  it.each<readonly [string, Action]>([
    ["move container to workspace 3", WindowAction.WindowSentToWorkspace("3")],
    ["floating toggle", WindowAction.FloatToggled()],
    [
      "address-bar toggle",
      WindowAction.AddressBarSwitched(AddressBarChange.Toggle),
    ],
    ["fullscreen toggle", WindowAction.FullscreenToggled(false)],
    ["kill", WindowAction.WindowKilled()],
    ["move left", WindowAction.WindowStepped(Direction.Left)],
    ["layout tabbed", WindowAction.LayoutSet(Layout.Tabbed)],
    ["move scratchpad", WindowAction.WindowSentToScratchpad()],
  ])(
    "runs `%s` on the window it names, not the focused one",
    (command, action) => {
      expect(parseWindowCommand(command.split(" "), "app:app-3")).toStrictEqual(
        Ok(windowActedOn("app:app-3", action)),
      );
    },
  );

  it("refuses a command that acts on no window", () => {
    // On a window, it would act on the user's desk instead.
    expect(parseWindowCommand(["workspace", "2"], "app:app-3")).toStrictEqual(
      Err(
        "manganese: `workspace 2` acts on no window, so it runs only on the focus",
      ),
    );
  });

  it("refuses a command it does not know", () => {
    expect(parseWindowCommand(["teleport"], "app:app-3")).toStrictEqual(
      Err("manganese: no command `teleport`"),
    );
  });
});

describe("completeCommand", () => {
  it.each([["workspace"], ["move container to workspace"]])(
    "offers every workspace after `%s`",
    (typed) => {
      expect(completeCommand(typed.split(" "))).toStrictEqual(WORKSPACES);
    },
  );

  it("offers nothing after words that take no workspace", () => {
    expect(completeCommand(["keymap"])).toStrictEqual([]);
  });
});

describe("parseAgentCommand", () => {
  it("makes the workspace an agent goes to its own, whatever window it is in", () => {
    // Its windows open there; the user's screens stay as they are.
    expect(
      [undefined, "app:app-3"].map((window) =>
        parseAgentCommand(["workspace", "7"], "agent-3", window),
      ),
    ).toStrictEqual([
      Ok(WindowAction.AgentWorkspaceChosen("agent-3", "7")),
      Ok(WindowAction.AgentWorkspaceChosen("agent-3", "7")),
    ]);
  });

  it.each([
    ["with_user", true],
    ["own", false],
  ] as const)(
    "says whether the agent's windows open beside the user's for `workspace %s`",
    (word, withUser) => {
      expect(
        parseAgentCommand(["workspace", word], "agent-3", undefined),
      ).toStrictEqual(Ok(WindowAction.AgentStaysWithUser("agent-3", withUser)));
    },
  );

  it("runs a command on a window on the agent's window", () => {
    expect(parseAgentCommand(["kill"], "agent-3", "app:app-3")).toStrictEqual(
      Ok(windowActedOn("app:app-3", WindowAction.WindowKilled())),
    );
  });

  it("refuses a command on a window when the agent is in none", () => {
    expect(parseAgentCommand(["kill"], "agent-3", undefined)).toStrictEqual(
      Err(
        "manganese: your seat's keyboard is in no window: name one with --window, or focus_window one first",
      ),
    );
  });

  it.each(["lock", "workspace next_on_output", 'set-tree {"workspaces":[]}'])(
    "refuses `%s`, which acts on the user's desk",
    (command) => {
      expect(
        parseAgentCommand(command.split(" "), "agent-3", "app:app-3"),
      ).toStrictEqual(
        Err(
          `manganese: \`${command}\` acts on the user's desk, so an agent can't run it`,
        ),
      );
    },
  );
});
