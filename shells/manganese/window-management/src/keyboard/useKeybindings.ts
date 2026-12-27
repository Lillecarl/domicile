import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import type { KeyBinding } from "@domicile-desktop/sdk/bind-keys";
import { bindKeys } from "@domicile-desktop/sdk/bind-keys";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { KeymapChoiceKind } from "@domicile-desktop/sdk/keymap-choice";
import { logger } from "@domicile-desktop/sdk/logger";
import type { ShellKeybindings } from "@domicile-desktop/sdk/own-keybindings";
import type { CommandRan } from "@domicile-desktop/sdk/shell-command";
import { useEffect, useEffectEvent, useRef } from "react";
import { flushSync } from "react-dom";
import type { SavedTree } from "../saved-tree";
import { WindowAction, WindowActionKind } from "../window-state";

import {
  COMMAND_HELP,
  completeCommand,
  parseAgentCommand,
  parseCommand,
  parseWindowCommand,
} from "./command";
import type { Query } from "./query";
import { parseQuery, QUERY_HELP } from "./query";

const log = logger("windows");

/** Every command and query, for `domicile list-shell-commands`. */
const HELP = [...COMMAND_HELP, ...QUERY_HELP];

/** Report an unknown command. */
const logToConsole = (error: string): void => {
  log.error(error);
};

type Options = {
  domicile: Domicile;
  /** The shell's keybindings. */
  keybindings: ShellKeybindings;
  /** The names of the config's keymaps, once the desktop has listed them. */
  keymaps?: readonly string[] | undefined;
  /** Whether the launcher is open, which blocks every key but its own. */
  launcherOpen: boolean;
  /** Whether the desktop is locked, which blocks every key but a few. */
  locked: boolean;
  /** The desk-wide binding mode, whichever page entered it. */
  mode: string;
  /** Whether the overview is open, which blocks every key but its own. */
  overviewOpen: boolean;
  /** Receives the action a key asks for. */
  onAction: (action: WindowAction) => void;
  /** Called when a key on this page enters a binding mode. */
  onModeChanged: (mode: string) => void;
  /** Answers a query such as `get-tree` with JSON. */
  answer: (query: Query) => string;
  /**
   * The window on a workspace that a command's `--window` names, by its app
   * id or a browser window's engine id; see `windowNamed`.
   */
  windowNamed: (name: string) => string | undefined;
  /**
   * A `set-tree` tree by the desk's ids, and the windows it names that are not
   * open; see `openTree`.
   */
  openTree: (tree: SavedTree) => {
    notOpen: readonly string[];
    tree: SavedTree;
  };
  /** Reports unknown commands. Injectable for tests. */
  report?: typeof logToConsole;
};

/**
 * Bind the shell's keys and dispatch their commands.
 *
 * The SDK grabs the chords and reads each `shortcut` in the binding mode. This
 * hook parses `send-shell` commands (see `command.ts`), blocks keys while the
 * desktop is locked or the launcher or the overview is open, and syncs the
 * binding mode.
 *
 * The mode is desk-wide: each monitor is a separate page, so a mode entered on
 * one page goes out via `onModeChanged` and comes back to every page as
 * `mode`.
 *
 * Binds once per host and keybindings, not per render.
 */
export const useKeybindings = ({
  answer,
  domicile,
  keybindings,
  keymaps,
  launcherOpen,
  locked,
  mode,
  onAction,
  onModeChanged,
  openTree,
  overviewOpen,
  report = logToConsole,
  windowNamed,
}: Options): void => {
  const binding = useRef<KeyBinding | undefined>(undefined);

  // At once, effects and all: the browser sends the next key to whichever
  // window has the keyboard when this returns, and an effect moves it.
  //
  // `session` turns before this page is drawn with `locked`.
  const act = (action: WindowAction): void => {
    const isLocked = locked || domicile.session.locked === true;
    if (!isLocked || HEARD_WHILE_LOCKED.has(action.kind)) {
      flushSync(() => {
        onAction(action);
      });
    }
  };

  // A known command the launcher or overview holds back still counts as run:
  // it is the shell's to hold back. A query changes nothing, so it always
  // answers.
  const onFocusCommand = useEffectEvent(
    (args: readonly string[]): Result<CommandRan, string> => {
      const query = parseQuery(args);
      if (query !== undefined) {
        return Ok({ output: answer(query) });
      }
      const known = parseCommand(args).andThen((action) =>
        withKnownKeymap(action, keymaps),
      );
      return known.map((action): CommandRan => {
        // A script sends it, so neither the launcher nor the overview holds it
        // back.
        if (action.kind === WindowActionKind.TreeLoaded) {
          const { notOpen, tree } = openTree(action.tree);
          act(WindowAction.TreeLoaded(tree));
          return leftOut(notOpen);
        }
        // The lock screen covers both, so they hold nothing back under it.
        if (
          locked ||
          ((!launcherOpen || heardOverLauncher(action)) &&
            (!overviewOpen || HEARD_OVER_OVERVIEW.has(action.kind)))
        ) {
          act(action);
        }
        return "ran";
      });
    },
  );

  // A command on a window, such as an agent's on one it holds, acts on that
  // window, so neither the launcher nor the overview holds it back.
  const onWindowCommand = useEffectEvent(
    (args: readonly string[], window: string): Result<CommandRan, string> => {
      const id = windowNamed(window);
      return id === undefined
        ? Err(`manganese: no workspace holds window ${window}`)
        : parseWindowCommand(args, id).map((action) => {
            act(action);
            return "ran" as const;
          });
    },
  );

  // An agent's command acts on its own desk: its windows and the workspace
  // they open on, never the user's focus.
  const onAgentCommand = useEffectEvent(
    (
      args: readonly string[],
      window: string | undefined,
      agent: string,
    ): Result<CommandRan, string> => {
      const id = window === undefined ? undefined : windowNamed(window);
      return window !== undefined && id === undefined
        ? Err(`manganese: no workspace holds window ${window}`)
        : parseAgentCommand(args, agent, id).map((action) => {
            act(action);
            return "ran" as const;
          });
    },
  );

  const onCommand = useEffectEvent(
    (
      args: readonly string[],
      window: string | undefined,
      agent: string | undefined,
    ): Result<CommandRan, string> => {
      if (agent !== undefined) {
        return onAgentCommand(args, window, agent);
      } else if (window === undefined) {
        return onFocusCommand(args);
      } else {
        return onWindowCommand(args, window);
      }
    },
  );

  const reportRefusal = useEffectEvent((why: string) => {
    report(why);
  });

  const modeChanged = useEffectEvent((entered: string) => {
    onModeChanged(entered);
  });

  useEffect(() => {
    const bound = bindKeys(domicile, keybindings, {
      commands: HELP,
      // Rendered before the chord's event returns, so the focus a command
      // moves is asked for before the engine lets the keys after it go.
      onCommand: (args, window, agent) =>
        flushSync(() => onCommand(args, window, agent)),
      onComplete: completeCommand,
      onModeChanged: modeChanged,
      reportRefusal: (why) => {
        reportRefusal(why);
      },
    });
    binding.current = bound;
    return bound.unbind;
  }, [domicile, keybindings]);

  // Must follow the binding effect, so the first mode reaches a live binding.
  useEffect(() => {
    binding.current?.setMode(mode);
  }, [mode]);
};

/** `action`, unless it switches to a keymap `keymaps` doesn't have. */
const withKnownKeymap = (
  action: WindowAction,
  keymaps: readonly string[] | undefined,
): Result<WindowAction, string> =>
  action.kind === WindowActionKind.KeymapSelected &&
  action.choice.kind === KeymapChoiceKind.Named &&
  keymaps?.includes(action.choice.name) === false
    ? Err(
        `manganese: no keymap \`${action.choice.name}\`; the config has ${keymaps
          .map((name) => `\`${name}\``)
          .join(", ")}`,
      )
    : Ok(action);

/** `set-tree`'s answer: a line for each window `ids` it left out. */
const leftOut = (ids: readonly string[]): CommandRan =>
  ids.length === 0
    ? "ran"
    : { output: ids.map((id) => `not open: ${id}`).join("\n") };

/**
 * The actions a key runs while the desktop is locked: the keys a keyboard's
 * hardware labels, the keymap the passphrase is typed on, the night light and
 * the dictation chord's release. None shows or changes what is behind the lock
 * screen.
 */
const HEARD_WHILE_LOCKED: ReadonlySet<WindowActionKind> = new Set([
  WindowActionKind.DictationStopped,
  WindowActionKind.KeymapSelected,
  WindowActionKind.MediaKeyPressed,
  WindowActionKind.NightLightToggled,
]);

/**
 * Whether an action runs while the launcher is open.
 *
 * The launcher is modal, so keys must not act on windows behind it. Its own
 * toggle runs, and so do the {@link HEARD_ANYWHERE} ones.
 */
const heardOverLauncher = (action: WindowAction): boolean =>
  action.kind === WindowActionKind.LauncherToggled ||
  HEARD_ANYWHERE.has(action.kind);

/**
 * The actions a key runs over the launcher and the overview alike, as they act
 * on no window: locking, the hardware keys, a screenshot, which is how either
 * is shot, a layout switch, as for a name typed in the launcher, and the
 * dictation chord's release, so the microphone turns off.
 */
const HEARD_ANYWHERE: ReadonlySet<WindowActionKind> = new Set([
  WindowActionKind.DeskLocked,
  WindowActionKind.DictationStopped,
  WindowActionKind.KeymapSelected,
  WindowActionKind.MediaKeyPressed,
  WindowActionKind.ScreenshotTaken,
]);

/**
 * The actions a key runs while the overview is open: its own, which steer it
 * (see `steeredInOverview`), close it or swap it for the launcher or the
 * clipboard, and the {@link HEARD_ANYWHERE} ones. The overview is for picking a
 * workspace, so keys that open or work windows behind it wait.
 */
const HEARD_OVER_OVERVIEW: ReadonlySet<WindowActionKind> = new Set([
  ...HEARD_ANYWHERE,
  WindowActionKind.ClipboardToggled,
  WindowActionKind.FocusStepped,
  WindowActionKind.LauncherToggled,
  WindowActionKind.LayerLowered,
  WindowActionKind.LayerRaised,
  WindowActionKind.OverviewDismissed,
  WindowActionKind.OverviewShown,
  WindowActionKind.OverviewToggled,
  WindowActionKind.WindowStepped,
]);
