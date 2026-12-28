// Parses the words of a `send-shell <words>` binding into a window action.
//
// - Commands use sway's syntax where sway has one (`focus left`, `layout
//   tabbed`), so sway bindings can be copied over. `lock`, `launcher`, `reopen`,
//   `overview`, `layer`, `clipboard`, `search-clipboard`, `fill-login`, `screenshot`, `terminal`,
//   `volume`, `mic`, `hints`,
//   `brightness`, `browser`, `keymap`, `notifications`, `idle-inhibitor`,
//   `night-light`, `tour`, `address-bar`, `set-tree`, `virtual-monitor`, `dictation` and
//   `resize grow <direction>` are manganese's own.
// - `exec <argv…>` runs the argv directly, not through `sh -c` as sway does.
// - An unknown command is a config error, so it returns an `Err`, not a throw.
//
// See docs/architecture/KEYBINDINGS.md.

import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import { InhibitorAction } from "@domicile-desktop/sdk/inhibitor-action";
import { KeymapChoice } from "@domicile-desktop/sdk/keymap-choice";
import type { ShellCommandHelp } from "@domicile-desktop/sdk/shell-command";

import { AddressBarChange } from "../address-bar-change";
import { Axis, Direction } from "../direction";
import { parseSavedTree } from "../saved-tree";
import { Layout } from "../tree/node";
import type { WindowAction as Action } from "../window-state";
import {
  ON_A_WINDOW,
  WindowAction,
  WindowActionKind,
  WORKSPACES,
  windowActedOn,
} from "../window-state";
import { MediaKey } from "./media-key";

/** Sway's direction words. */
const DIRECTIONS: readonly (readonly [word: string, way: Direction])[] = [
  ["left", Direction.Left],
  ["down", Direction.Down],
  ["up", Direction.Up],
  ["right", Direction.Right],
];

/** A command's words and its action. */
type Command = readonly [words: string, action: Action];

/** Every known command, by its words. */
const COMMANDS: ReadonlyMap<string, Action> = new Map<string, Action>([
  ["kill", WindowAction.WindowKilled()],
  // Manganese's: the window closed last, as a browser's reopen closed tab.
  ["reopen", WindowAction.WindowReopened()],
  // Sway has no lock command.
  ["lock", WindowAction.DeskLocked()],
  // Each screen's workspaces at once; a toggle, like the launcher.
  ["overview", WindowAction.OverviewToggled()],
  // Manganese's: one way each, for gestures that go one way.
  ["overview show", WindowAction.OverviewShown()],
  ["overview hide", WindowAction.OverviewDismissed()],
  // Manganese's: up hides the scratchpad or else shows the overview; down
  // closes the overview or else brings the scratchpad.
  ["layer up", WindowAction.LayerRaised()],
  ["layer down", WindowAction.LayerLowered()],
  // Clipboard history; a toggle, like the launcher.
  ["clipboard", WindowAction.ClipboardToggled()],
  // The area is picked in the screenshot dialog.
  ["screenshot", WindowAction.ScreenshotTaken()],
  // The dictation chord's press and release.
  ["dictation start", WindowAction.DictationStarted()],
  ["dictation stop", WindowAction.DictationStopped()],
  // The config's `terminal`; nothing on a desk that names none.
  ["terminal", WindowAction.TerminalOpened()],
  // The newest copy, as a site or a search.
  ["search-clipboard", WindowAction.ClipboardSearched()],
  // The drawer; a toggle, like the launcher.
  ["notifications", WindowAction.NotificationsToggled()],
  ["notifications clear", WindowAction.NotificationsCleared()],
  // Manganese's: the focused window's login, from the password manager. Again
  // calls it off.
  ["fill-login", WindowAction.LoginFillToggled()],
  // Manganese's: Vimium's labels, over the whole desktop. A toggle.
  ["hints", WindowAction.HintsToggled(false)],
  ["hints window", WindowAction.HintsToggled(true)],
  // The bar's eye; a toggle.
  ["idle-inhibitor", WindowAction.IdleInhibitorToggled()],
  // The brightness popover's switch; a toggle.
  ["night-light", WindowAction.NightLightToggled()],
  // Manganese's: setup and Settings start it.
  ["tour", WindowAction.TourStarted()],
  // Manganese's: the bar on the same page, with no reload.
  [
    "address-bar toggle",
    WindowAction.AddressBarSwitched(AddressBarChange.Toggle),
  ],
  ["address-bar show", WindowAction.AddressBarSwitched(AddressBarChange.Show)],
  ["address-bar hide", WindowAction.AddressBarSwitched(AddressBarChange.Hide)],
  [
    "shortcuts-inhibitor activate",
    WindowAction.ShortcutsInhibitorSwitched(InhibitorAction.Activate),
  ],
  [
    "shortcuts-inhibitor deactivate",
    WindowAction.ShortcutsInhibitorSwitched(InhibitorAction.Deactivate),
  ],
  [
    "shortcuts-inhibitor toggle",
    WindowAction.ShortcutsInhibitorSwitched(InhibitorAction.Toggle),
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
  ...DIRECTIONS.map(
    ([word, way]): Command => [`focus ${word}`, WindowAction.FocusStepped(way)],
  ),
  ["focus parent", WindowAction.ParentFocused()],
  ["focus child", WindowAction.ChildFocused()],
  ["focus mode_toggle", WindowAction.ModeSwapped()],
  ...DIRECTIONS.map(
    ([word, way]): Command => [`move ${word}`, WindowAction.WindowStepped(way)],
  ),
  ["move scratchpad", WindowAction.WindowSentToScratchpad()],
  ["split h", WindowAction.ContainerSplit(Axis.Horizontal)],
  ["split v", WindowAction.ContainerSplit(Axis.Vertical)],
  ["splith", WindowAction.ContainerSplit(Axis.Horizontal)],
  ["splitv", WindowAction.ContainerSplit(Axis.Vertical)],
  ["layout stacking", WindowAction.LayoutSet(Layout.Stacking)],
  ["layout tabbed", WindowAction.LayoutSet(Layout.Tabbed)],
  ["layout toggle split", WindowAction.SplitToggled()],
  // Manganese's: the focused tab becomes a group nested in its slot.
  ["group", WindowAction.TabSubgrouped()],
  // Manganese's: the pick mode over the window's page; a toggle.
  ["browser pick", WindowAction.PagePickToggled()],
  ["fullscreen toggle", WindowAction.FullscreenToggled(false)],
  ["fullscreen toggle global", WindowAction.FullscreenToggled(true)],
  ["floating toggle", WindowAction.FloatToggled()],
  ["scratchpad show", WindowAction.ScratchpadShown()],
  // Manganese's: one way each, for gestures that go one way.
  ["scratchpad bring", WindowAction.ScratchpadBrought()],
  ["scratchpad hide", WindowAction.ScratchpadHidden()],
  ...DIRECTIONS.map(
    ([word, way]): Command => [
      `resize grow ${word}`,
      WindowAction.WindowGrown(way),
    ],
  ),
  ["workspace next_on_output", WindowAction.WorkspaceStepped("next")],
  ["workspace prev_on_output", WindowAction.WorkspaceStepped("prev")],
  ...WORKSPACES.flatMap((name): Command[] => [
    [`workspace ${name}`, WindowAction.WorkspaceSelected(name)],
    [
      `move container to workspace ${name}`,
      WindowAction.WindowSentToWorkspace(name),
    ],
  ]),
]);

/**
 * Every command, for `domicile list-shell-commands`. Matches the tables in
 * this package's docs/KEYS.md; `command.test.ts` checks each parses, none is
 * missing, and `window` marks exactly those in `ON_A_WINDOW`.
 */
export const COMMAND_HELP: readonly ShellCommandHelp[] = [
  {
    description: "Close the window, or the `focus parent` selection.",
    usage: "kill",
    window: true,
  },
  { description: "Move focus.", usage: "focus left|right|up|down" },
  {
    description: "Select the enclosing container, or go back to the window.",
    usage: "focus parent|child",
  },
  {
    description: "Switch between floating and tiled windows.",
    usage: "focus mode_toggle",
  },
  {
    description:
      "Move the window, or the selection, along its tabs, then out of its group.",
    usage: "move left|right|up|down",
    window: true,
  },
  {
    description: "Hide the window in the scratchpad.",
    usage: "move scratchpad",
    window: true,
  },
  {
    description:
      "Show the oldest hidden window, or hide the shown one; or one way only.",
    usage: "scratchpad show|bring|hide",
  },
  {
    description: "Send the window, or the selection, to workspace 1–10.",
    usage: "move container to workspace <name>",
    window: true,
  },
  {
    agent: true,
    description:
      "Go to workspace 1–10, or back if it is shown. From an agent: open its windows there.",
    usage: "workspace <name>",
  },
  {
    agent: true,
    description:
      "From an agent: open its windows beside the user's, wherever they are, or back on its own workspace, one the user isn't on (the default).",
    usage: "workspace with_user|own",
  },
  {
    description: "Go to the next or previous workspace on this screen.",
    usage: "workspace next_on_output|prev_on_output",
  },
  {
    description:
      "Move the window, or the selection, out of its tab group, right or below.",
    usage: "split h|v",
    window: true,
  },
  {
    description: "The same as `split h` and `split v`.",
    usage: "splith|splitv",
    window: true,
  },
  {
    description: "Set the container's layout.",
    usage: "layout stacking|tabbed",
    window: true,
  },
  {
    description: "Switch the container between splits and tabs.",
    usage: "layout toggle split",
    window: true,
  },
  {
    description: "Fullscreen on this screen, or every screen.",
    usage: "fullscreen toggle [global]",
    window: true,
  },
  {
    description: "Float or tile the window.",
    usage: "floating toggle",
    window: true,
  },
  {
    description:
      "Show or hide a browser window's address bar, on the same page.",
    usage: "address-bar toggle|show|hide",
    window: true,
  },
  {
    description: "Grow the window that way.",
    usage: "resize grow left|right|up|down",
    window: true,
  },
  { description: "Open the config's terminal.", usage: "terminal" },
  {
    description: "Bring back the window closed last, where it was.",
    usage: "reopen",
  },
  { description: "Lock the desktop.", usage: "lock" },
  {
    description:
      "Turn the focused tab into a group of its own, nested in its slot.",
    usage: "group",
    window: true,
  },
  {
    description: "Pick elements of the browser window's page, or stop picking.",
    usage: "browser pick",
    window: true,
  },
  {
    description: "Toggle the launcher, its box starting with the text given.",
    usage: "launcher [<text>]",
  },
  {
    description:
      "Toggle the overview of every screen's workspaces, or one way only.",
    usage: "overview [show|hide]",
  },
  {
    description:
      "Step from the scratchpad to the desk to the overview, or back down.",
    usage: "layer up|down",
  },
  { description: "Toggle the clipboard history.", usage: "clipboard" },
  { description: "Take a screenshot, as Print does.", usage: "screenshot" },
  {
    description:
      "Turn the microphone on to dictate into the focused window, or off to type what was said.",
    usage: "dictation start|stop",
  },
  {
    description:
      "Open the newest copy in a browser window, as a site or a search.",
    usage: "search-clipboard",
  },
  {
    description: "Step the default output's volume, or toggle its mute.",
    usage: "volume up|down|mute",
  },
  { description: "Toggle the default microphone's mute.", usage: "mic mute" },
  { description: "Step the brightness.", usage: "brightness up|down" },
  {
    description:
      "Play, pause or skip in the media player that is playing, or the last that played.",
    usage: "player play-pause|stop|next|previous",
  },
  {
    description: "Toggle the notification drawer, or clear every notification.",
    usage: "notifications [clear]",
  },
  {
    description:
      "Fill the focused window's login from your password manager, or call it off.",
    usage: "fill-login",
  },
  {
    description:
      "Label the links and controls to press from the keyboard, or only links, to open one in a new window.",
    usage: "hints [window]",
  },
  { description: "Toggle keeping the screens on.", usage: "idle-inhibitor" },
  { description: "Toggle the night light.", usage: "night-light" },
  {
    description: "Show a new person around, from the first step.",
    usage: "tour",
  },
  {
    description:
      "Lay the desk out as a tree `get-tree` printed. Prints the windows it names that aren't open.",
    usage: "set-tree <tree>",
  },
  {
    description: "Add a monitor with no connector, 1920x1080 by default.",
    usage: "virtual-monitor add [<width>x<height>]",
  },
  {
    description: "Remove the newest virtual monitor.",
    usage: "virtual-monitor remove",
  },
  {
    description: "Switch every keyboard to the next keymap, or the one named.",
    usage: "keymap next|<name>",
  },
  {
    description:
      "Turn off, or back on, the focused window's hold on your shortcuts.",
    usage: "shortcuts-inhibitor toggle|activate|deactivate",
  },
];

/** Parse the words after `send-shell`, or `Err` for an unknown command. */
export const parseCommand = (
  args: readonly string[],
): Result<Action, string> => {
  const [verb, ...argv] = args;
  switch (verb) {
    case "keymap":
      return parseKeymap(argv);
    case "launcher":
      return Ok(WindowAction.LauncherToggled(startingLine(argv)));
    case "set-tree":
      return parseSetTree(argv);
    case "virtual-monitor":
      return parseVirtualMonitor(args);
    default:
      return parseNamed(args);
  }
};

/**
 * The words that can follow `args`, for `domicile completions`: the
 * workspace names after `workspace` and `move container to workspace`.
 */
export const completeCommand = (args: readonly string[]): readonly string[] =>
  TAKES_A_WORKSPACE.has(args.join(" ")) ? WORKSPACES : [];

/** The commands whose next word is a workspace's name. */
const TAKES_A_WORKSPACE: ReadonlySet<string> = new Set([
  "workspace",
  "move container to workspace",
]);

/**
 * What `launcher <words>` starts the launcher's box with: the words and a
 * space, for the user to type on from.
 *
 * A toggle, so the same key opens and closes it. Escape and the backdrop
 * close it from the dialog (see `launcher/Launcher.tsx`).
 */
const startingLine = (words: readonly string[]): string =>
  words.map((word) => `${word} `).join("");

/** Parse `keymap next` or `keymap <name>`; a name may hold spaces. */
const parseKeymap = (words: readonly string[]): Result<Action, string> => {
  const name = words.join(" ");
  if (name === "") {
    return Err("manganese: `keymap` names no keymap");
  } else {
    return Ok(
      WindowAction.KeymapSelected(
        name === "next" ? KeymapChoice.Next() : KeymapChoice.Named(name),
      ),
    );
  }
};

/** Parse `set-tree <tree>`, a tree as `get-tree` prints it. */
const parseSetTree = (words: readonly string[]): Result<Action, string> => {
  const json = words.join(" ");
  return json === ""
    ? Err("manganese: `set-tree` names no tree; give it what `get-tree` prints")
    : parseSavedTree(json)
        .map((tree) => WindowAction.TreeLoaded(tree))
        .mapErr(
          (why) => `manganese: \`set-tree\` can't load that tree: ${why}`,
        );
};

/** A virtual monitor's size when `virtual-monitor add` names none. */
const DEFAULT_VIRTUAL_MONITOR = { height: 1080, width: 1920 };

/** Parse `virtual-monitor add [<width>x<height>]` or `virtual-monitor remove`. */
const parseVirtualMonitor = (
  args: readonly string[],
): Result<Action, string> => {
  const [, verb, size, ...rest] = args;
  const dimensions = /^([1-9]\d*)x([1-9]\d*)$/.exec(size ?? "");
  if (rest.length > 0) {
    return virtualMonitorUsage(args);
  } else if (verb === "remove" && size === undefined) {
    return Ok(WindowAction.VirtualMonitorRemoved());
  } else if (verb === "add" && size === undefined) {
    return Ok(WindowAction.VirtualMonitorAdded(DEFAULT_VIRTUAL_MONITOR));
  } else if (verb === "add" && dimensions !== null) {
    return Ok(
      WindowAction.VirtualMonitorAdded({
        height: Number(dimensions[2]),
        width: Number(dimensions[1]),
      }),
    );
  } else {
    return virtualMonitorUsage(args);
  }
};

const virtualMonitorUsage = (args: readonly string[]): Result<Action, string> =>
  Err(
    `manganese: no command \`${args.join(" ")}\`; write \`virtual-monitor add [<width>x<height>]\` or \`virtual-monitor remove\``,
  );

/**
 * Parse the words of a command on window `id`, as its `--window` or an agent
 * sends it, into that command run on `id` rather than the focus. A command
 * that acts on no window, such as `workspace 2` or `lock`, is refused: on a
 * window it would act on the user's desk instead.
 */
export const parseWindowCommand = (
  args: readonly string[],
  id: string,
): Result<Action, string> =>
  parseCommand(args).andThen((action) =>
    ON_A_WINDOW.has(action.kind)
      ? Ok(windowActedOn(id, action))
      : Err(
          `manganese: \`${args.join(" ")}\` acts on no window, so it runs only on the focus`,
        ),
  );

/** The agent's commands that say where its windows open: whether beside the user's. */
const AGENT_PLACEMENTS: ReadonlyMap<string, boolean> = new Map([
  ["workspace with_user", true],
  ["workspace own", false],
]);

/**
 * Parse the words of a command agent `agent` (a seat id) sent. `window` is
 * the window it acts on: the one its `--window` named, or the agent's own
 * focus. `workspace <name>` makes that workspace the agent's own, where its
 * windows open, and changes no screen; `workspace with_user` opens them
 * beside the user's instead, and `workspace own` back on its own. A command
 * on a window acts on `window`. Every other command acts on the user's desk,
 * so it is refused.
 */
export const parseAgentCommand = (
  args: readonly string[],
  agent: string,
  window: string | undefined,
): Result<Action, string> => {
  const placed = AGENT_PLACEMENTS.get(args.join(" "));
  return placed === undefined
    ? parseOtherAgentCommand(args, agent, window)
    : Ok(WindowAction.AgentStaysWithUser(agent, placed));
};

/** {@link parseAgentCommand} for a command anybody can send. */
const parseOtherAgentCommand = (
  args: readonly string[],
  agent: string,
  window: string | undefined,
): Result<Action, string> =>
  parseCommand(args).andThen((action) => {
    if (action.kind === WindowActionKind.WorkspaceSelected) {
      return Ok(WindowAction.AgentWorkspaceChosen(agent, action.name));
    } else if (!ON_A_WINDOW.has(action.kind)) {
      return Err(
        `manganese: \`${args.join(" ")}\` acts on the user's desk, so an agent can't run it`,
      );
    } else if (window === undefined) {
      return Err(
        "manganese: your seat's keyboard is in no window: name one with --window, or focus_window one first",
      );
    } else {
      return Ok(windowActedOn(window, action));
    }
  });

/** Look up a command in {@link COMMANDS}; an unknown workspace says which there are. */
const parseNamed = (args: readonly string[]): Result<Action, string> => {
  const command = args.join(" ");
  const action = COMMANDS.get(command);
  if (action !== undefined) {
    return Ok(action);
  } else if (TAKES_A_WORKSPACE.has(args.slice(0, -1).join(" "))) {
    return Err(
      `manganese: no command \`${command}\`; workspaces are named 1 to 10`,
    );
  } else {
    return Err(`manganese: no command \`${command}\``);
  }
};
