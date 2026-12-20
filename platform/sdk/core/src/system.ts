// The types of the compositor's system calls: their errors, files, processes,
// D-Bus and watches. A shell makes the calls through its desktop's
// namespaces; see docs/SHELL-SYSTEM-ACCESS.md.

import type { Result } from "@cprussin/option-result";

/** Why a system call failed, as the compositor said. */
export enum SystemErrorKind {
  NotFound,
  PermissionDenied,
  AlreadyExists,
  NotADirectory,
  IsADirectory,
  /** Bad data, an empty argv, or an id already running: a bug in the caller. */
  InvalidInput,
  /** The desktop is locked. See docs/LOCK.md. */
  Locked,
  /** A D-Bus method returned an error; the message starts with its name. */
  Dbus,
  /** The user dismissed the dialog the call put up. */
  Canceled,
  /**
   * The compositor exited with the call open. A watch or other {@link
   * Listening} never ends this way: it listens again under the next
   * compositor. See "A compositor restart" in docs/architecture/ENGINE-FORK.md.
   */
  CompositorGone,
  Other,
}

/** Why the lock did not take a passphrase. See docs/LOCK.md. */
export enum UnlockRefusal {
  /** The compositor checked it, and it is wrong. */
  WrongPassphrase,
  /** The compositor could not check it, such as a PAM module missing. */
  Unverifiable,
  /** Sent during the wait after repeated refused passphrases, so not checked. */
  TooSoon,
}

/** A passphrase the lock did not take. */
export type UnlockRefused = {
  refusal: UnlockRefusal;
  /** Refused passphrases, wrong or unverifiable, since the desktop last opened. */
  failures: number;
  /** How long the compositor refuses every passphrase, unchecked. */
  retryInMs: number;
};

export type SystemError = {
  kind: SystemErrorKind;
  /** The operating system's description, for logs. */
  message: string;
};

export enum FileType {
  File,
  Directory,
  Symlink,
  /** A device, socket or pipe. */
  Other,
}

/**
 * An application installed on the desk, from its desktop entry's
 * unlocalized keys. See
 * https://specifications.freedesktop.org/desktop-entry-spec/latest/.
 */
export type InstalledApp = {
  /** The desktop file ID: its path under `applications/`, `/` read as `-`, `.desktop` included. */
  id: string;
  name: string;
  genericName: string | undefined;
  keywords: string[];
  comment: string | undefined;
  /** `Icon`: an icon theme's name for it, or an absolute path. */
  icon: string | undefined;
  /** `X-Domicile-Preview`, in the same form as `icon`. */
  preview: string | undefined;
  /** `StartupWMClass`: the app id of the window it opens, if not its own. */
  windowClass: string | undefined;
  /** `MimeType`: the content types it opens. */
  mimeTypes: string[];
  /** It runs in the desk's terminal, as htop and vim do. */
  terminal: boolean;
  /** `NoDisplay`: not for a launcher to list, though it opens files. */
  noDisplay: boolean;
  /** The argv that starts it, in the desk's terminal for a `terminal` one. */
  command: string[];
};

/** An application as its desktop entry names and draws it. */
export type AppName = {
  /** The ID asked for. */
  id: string;
  name: string;
  /** An icon theme's name or an absolute path, to find with `icons`. */
  icon: string;
};

/** Where to find icons by name. */
export type IconQuery = {
  /** The contexts searched: `apps`, `status`, `actions` and so on. */
  contexts: readonly string[];
  /** The size drawn at, in CSS pixels. */
  size: number;
  /** The icon theme searched before `hicolor`, or none for `hicolor` alone. */
  theme?: string | undefined;
};

/** An icon found by name. */
export type FoundIcon = {
  /** The name asked for. */
  name: string;
  /** A `data:` URL. */
  url: string;
  /**
   * Drawn in one color, to be tinted to the text around it, such as a CSS
   * mask over `currentColor`.
   */
  symbolic: boolean;
};

/** An application that opens a file, and the argv it opens the file with. */
export type Opener = { app: InstalledApp; command: string[] };

/** What opens a file. */
export type Openers = {
  contentType: string;
  /**
   * The one `domicile open` runs first, then each type's defaults and the
   * rest that declare it, nearest type first.
   */
  openers: Opener[];
};

export type DirEntry = {
  name: string;
  /** The entry's own type: a symlink is not followed. */
  fileType: FileType;
};

export type Stat = {
  /** What the path is, following symlinks. */
  fileType: FileType;
  /** In bytes. Files under `/sys` and `/proc` report 0 or 4096. */
  size: number;
  modifiedMs: number | undefined;
  /**
   * The absolute path with every link resolved, so two paths to one file
   * compare equal; `undefined` from a host too old to say.
   */
  realPath: string | undefined;
};

export enum Signal {
  Hup,
  Int,
  Term,
  Kill,
  Usr1,
  Usr2,
}

export type SpawnOptions = {
  /** Where it runs; the home by default. Relative paths start at the home. */
  cwd?: string;
  /** Added to the desktop's environment. */
  env?: Readonly<Record<string, string>>;
  /** Whether {@link Subprocess.write} can reach it; `/dev/null` otherwise. */
  stdin?: boolean;
};

/** How a process ended: its exit code, or the signal that killed it. */
export type Exit = {
  code: number | undefined;
  signal: number | undefined;
};

export type Subprocess = {
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  /** Settles after all of its output. */
  exited: Promise<Result<Exit, SystemError>>;
  write: (data: Uint8Array | string) => void;
  closeStdin: () => void;
  /** Signals its process group: {@link Signal.Term} by default. */
  kill: (signal?: Signal) => void;
};

/** A terminal's size in character cells. */
export type TerminalSize = {
  cols: number;
  rows: number;
};

export type TerminalOptions = Omit<SpawnOptions, "stdin"> & {
  /** Its size at the start; {@link TerminalProcess.resize} changes it. */
  size: TerminalSize;
};

/**
 * A process on a pseudo-terminal of its own, its controlling terminal: what
 * a terminal emulator runs. It reads what {@link TerminalProcess.write}
 * types and writes everything to {@link TerminalProcess.output}.
 */
export type TerminalProcess = {
  output: ReadableStream<Uint8Array>;
  /**
   * Settles when the process exits, after the output it wrote, even while a
   * program it left in the background holds the terminal.
   */
  exited: Promise<Result<Exit, SystemError>>;
  /** Type `data` on the terminal, as keys pressed. */
  write: (data: Uint8Array | string) => void;
  /** Its foreground process group gets `SIGWINCH`. */
  resize: (size: TerminalSize) => void;
  /**
   * Signals the process's own group. Its foreground job may be another
   * group: {@link Signal.Hup} is what closing a terminal sends a shell,
   * which passes it on to its jobs.
   */
  kill: (signal?: Signal) => void;
};

export enum Bus {
  Session,
  System,
}

/**
 * A D-Bus method call. `body` holds one JSON value per complete type in
 * `signature`, written as `domicile_host::dbus_json` describes: `v` is
 * `{ signature, value }`, `a{KV}` an object, structures and arrays arrays.
 */
export type DbusCall = {
  bus: Bus;
  destination: string;
  path: string;
  interface: string;
  member: string;
  /** Empty, the default, for no arguments. */
  signature?: string;
  body?: readonly unknown[];
};

/** A D-Bus body: what a method returned, or a signal carried. */
export type DbusBody = {
  signature: string;
  /** Untyped: parse it with a schema for the signature you expect. */
  body: unknown[];
};

/** The signals to report: those matching every field given. */
export type DbusMatch = {
  bus: Bus;
  sender?: string;
  path?: string;
  interface?: string;
  member?: string;
};

/** Which kind of {@link ReadoutWord} a word is. */
export enum ReadoutWordKind {
  Is,
  OneOf,
  Name,
  Whole,
  Under,
}

/**
 * What one argument of a {@link LockReadout} may be: exactly a string, one of
 * several, any non-empty text, a whole number from 0 to a bound, or, only as
 * a call's destination, a well-known bus name below a prefix that ends in `.`.
 */
export const ReadoutWord = {
  Is: (value: string) => ({ kind: ReadoutWordKind.Is as const, value }),
  Name: () => ({ kind: ReadoutWordKind.Name as const }),
  OneOf: (values: readonly string[]) => ({
    kind: ReadoutWordKind.OneOf as const,
    values,
  }),
  Under: (prefix: string) => ({ kind: ReadoutWordKind.Under as const, prefix }),
  Whole: (bound: number) => ({ bound, kind: ReadoutWordKind.Whole as const }),
};

export type ReadoutWord = ReturnType<
  (typeof ReadoutWord)[keyof typeof ReadoutWord]
>;

/** A D-Bus method call a {@link LockReadout} lets a locked desktop make. */
export type ReadoutCall = {
  bus: Bus;
  destination: ReadoutWord;
  path: string;
  interface: string;
  member: string;
  /** Empty, the default, for no arguments. */
  signature?: string;
  /** One word per argument of `signature`. */
  body?: readonly ReadoutWord[];
};

/** A program a {@link LockReadout} lets a locked desktop run. */
export type ReadoutSpawn = {
  argv: readonly ReadoutWord[];
  /** Only `LANG`, `LC_*` and `TZ`. */
  env?: Readonly<Record<string, string>>;
};

/** Which kind of {@link LockReadout} an entry is. */
export enum LockReadoutKind {
  Call,
  Match,
  Spawn,
}

/**
 * One kind of call a locked desktop still runs for its lock screen, and the
 * arguments it takes. The compositor refuses a list that breaks its rules;
 * what the rules allow, the list's author answers for. Prefer the lists the
 * `system-*` libraries export. See
 * docs/architecture/LOCK-READOUTS-FROM-THE-SHELL.md.
 */
export const LockReadout = {
  Call: (call: ReadoutCall) => ({ call, kind: LockReadoutKind.Call as const }),
  Match: (match: DbusMatch) => ({
    kind: LockReadoutKind.Match as const,
    match,
  }),
  Spawn: (spawn: ReadoutSpawn) => ({
    kind: LockReadoutKind.Spawn as const,
    spawn,
  }),
};

export type LockReadout = ReturnType<
  (typeof LockReadout)[keyof typeof LockReadout]
>;

export type DbusSignal = DbusBody & {
  sender: string;
  path: string;
  interface: string;
  member: string;
};

export type Listening<T> = {
  /** Closes when it ends. */
  items: ReadableStream<T>;
  stop: () => void;
  /** `Ok` after {@link Listening.stop}, `Err` if it broke. */
  ended: Promise<Result<"stopped", SystemError>>;
};

/**
 * A watch's state, shared by the loop that listens and the function that
 * stops it: whether it was stopped, and the listening to stop with it.
 */
export class WatchState<T> {
  #listening: Listening<T> | undefined;
  #stopped = false;

  /** Whether {@link WatchState.stop} was called. */
  get stopped(): boolean {
    return this.#stopped;
  }

  /**
   * Keeps `listening` to stop with the watch, and stops it now if the watch
   * already was.
   */
  listen(listening: Listening<T>): void {
    this.#listening = listening;
    if (this.#stopped) {
      listening.stop();
    }
  }

  /** Stops the watch, and what it listens to. */
  stop(): void {
    this.#stopped = true;
    this.#listening?.stop();
  }
}

/** What a watch or a D-Bus match heard. */
export enum ListenedKind {
  /** A change or a signal. */
  Heard,
  /**
   * The compositor restarted, and the call was sent again for the next one.
   * Changes in between were not heard: read again what the items told you.
   */
  Missed,
}

export const Listened = {
  Heard: <T>(item: T) => ({ item, kind: ListenedKind.Heard as const }),
  Missed: () => ({ kind: ListenedKind.Missed as const }),
};

export type Listened<T> =
  | ReturnType<typeof Listened.Heard<T>>
  | ReturnType<typeof Listened.Missed>;

/** Part of a file: from `offset` (0 by default), `length` bytes or to the end. */
export type ByteRange = {
  offset?: number;
  length?: number;
};

/** What {@link System.run} collected. */
export type Ran = Exit & { stdout: string; stderr: string };

/** Where a screenshot from the shell's dialog went. */
export enum ScreenshotKeptKind {
  /** Saved under `$XDG_PICTURES_DIR/Screenshots/`. */
  Saved,
  /** Copied to the clipboard with Ctrl+C, and not saved. */
  Copied,
}

export const ScreenshotKept = {
  Copied: () => ({ kind: ScreenshotKeptKind.Copied as const }),
  /** Saved as the PNG at `path`. */
  Saved: (path: string) => ({ kind: ScreenshotKeptKind.Saved as const, path }),
};

export type ScreenshotKept = ReturnType<
  (typeof ScreenshotKept)[keyof typeof ScreenshotKept]
>;

/** A watch's `items` hear the absolute path of each change. */
export type Watch = Listening<Listened<string>>;

/** A button of the pointer {@link System.lendPointer} lends. */
export type PointerButton = "left" | "right" | "middle" | "back" | "forward";

/**
 * The user's pointer, lent to the page, as a touchpad it draws needs: one
 * more pointing device. Each call sends at once. Distances are logical
 * pixels; the desk accelerates none of them, so the page sends the motion it
 * wants. A distance that is not finite throws a `RangeError`.
 */
export type LentPointer = {
  /** Move the pointer by `dx`, `dy`. */
  move: (dx: number, dy: number) => void;
  press: (button: PointerButton) => void;
  release: (button: PointerButton) => void;
  /** Smooth scrolling; positive is down and right. */
  scroll: (dx: number, dy: number) => void;
  /** Give the pointer back: every button it holds comes up. */
  giveBack: () => void;
  /**
   * `Ok` after {@link LentPointer.giveBack}. `Err` when it went with its
   * compositor; the next one does not have it.
   */
  ended: Promise<Result<"given back", SystemError>>;
};

/** A monitor for {@link System.addVirtualMonitor} to add. */
export type VirtualMonitorMode = {
  /** Its description, such as the TV it is cast to. */
  name: string;
  width: number;
  height: number;
  refreshMhz: number;
  /**
   * Device pixels per logical pixel, such as 1.5: windows on it draw that
   * much finer. 1 when left out. Must be above zero.
   */
  scale?: number;
};

/** A monitor with no connector, which the desk extends onto. */
export type VirtualMonitor = {
  /** Its `wl_output` name, as `domicile.displays` names it. */
  output: string;
  /**
   * Resize it in place: it keeps its `wl_output`, its windows and its casts.
   * Allowed while the desktop is locked.
   */
  resize: (mode: Omit<VirtualMonitorMode, "name">) => void;
  remove: () => void;
  /**
   * `Ok` after {@link VirtualMonitor.remove}. `Err` when it went with its
   * compositor; the next one does not have it.
   */
  ended: Promise<Result<"removed", SystemError>>;
};
