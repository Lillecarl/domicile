// The commands `domicile send-shell` sends a shell, how a shell describes the
// ones it runs for `domicile list-shell-commands` and the keys that run them
// for `domicile list-bindings`, and how it answers each. See
// docs/architecture/KEYBINDINGS.md. Also the links `domicile open` hands a
// shell that claims their scheme; see docs/WRITING-A-SHELL.md#links.

/** One command a shell runs, as `domicile list-shell-commands` prints it. */
export type ShellCommandHelp = {
  /** Its words, such as `focus left|right|up|down` or `workspace <name>`. */
  readonly usage: string;
  /** What it does, in a sentence. */
  readonly description: string;
  /**
   * It acts on a window: the focus of whoever sends it, or the one
   * `--window <id>` names, which `domicile` shows after its first word.
   */
  readonly window?: boolean;
  /**
   * An agent runs it on its own desk, changing where the agent works rather
   * than what the user sees, such as choosing the workspace its windows open
   * on. Only a page with such a command hears an agent's command off a
   * window.
   */
  readonly agent?: boolean;
};

/** A command `domicile send-shell` sent, for the page to run and answer. */
export type ShellCommand = {
  /** The words after `send-shell`. */
  readonly words: readonly string[];
  /** Its number, which `domicile.shell.answer` names. */
  readonly sent: number;
  /**
   * The window it acts on, by app id or a browser window's engine id as seats
   * name windows, or `undefined` for the user's focus. Only a page with a
   * command that acts on a window hears one.
   */
  readonly window: string | undefined;
  /**
   * The agent seat that sent it (`DomicileSeat.id`), or `undefined` for the
   * user. Run an agent's command on the agent's own desk, never the user's.
   */
  readonly agent: string | undefined;
  /**
   * The page answers with the words that can follow `words`, as a JSON list
   * in its output, and runs nothing. Only a page that completes commands
   * hears one.
   */
  readonly complete: boolean;
};

/** One key or gesture a shell binds, as `domicile list-bindings` prints it. */
export type ShellBinding = {
  /** The binding mode it is in; `default` until a binding changes mode. */
  readonly mode: string;
  /** The chord or gesture, in the SDK's one spelling (`Meta+Shift+l`). */
  readonly chord: string;
  /** What it runs, as words: `send-shell focus left` or `mode resize`. */
  readonly action: string;
};

/**
 * A command the shell ran: `"ran"`, or with `output` for
 * `domicile send-shell` to print, such as a query's JSON.
 */
export type CommandRan = "ran" | { readonly output: string };

/**
 * A link handed to the shell because it claims the link's scheme: from
 * `domicile open` (and so `xdg-open` and applications' links) or the Email
 * portal.
 */
export type Link = {
  /** The link, such as `mailto:a@example.com?subject=Hi`. */
  readonly url: string;
  /** The desktop file id of the application that asked, when known. */
  readonly appId: string | undefined;
};
