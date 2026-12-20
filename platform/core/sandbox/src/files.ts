// What package code may not open: the kernel's process files under `/proc`,
// which hold every variable (`environ`) and the process's memory (`mem`, a
// write to which runs native code). A file is checked once it is open, by the
// filesystem it is on, so no link or rename swapped in after a check by
// name reaches the call: the call is given a path to the very file checked.

import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readlinkSync,
  statfsSync,
} from "node:fs";
import { constants as osConstants } from "node:os";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { guardHandles } from "./file-handles.ts";

/**
 * How a call uses the file it names:
 *
 * - `read`: reads one that exists.
 * - `change`: changes one that exists (`r+`, `truncate`).
 * - `write`: writes one, making it if missing.
 * - `new`: makes one that mustn't exist yet (`wx`, `COPYFILE_EXCL`).
 */
export type Access = "read" | "change" | "write" | "new";

/**
 * A file pinned for one call: `path` reaches the very file checked, through
 * the descriptor the pin holds open until `close`.
 */
export type Pinned = { readonly path: string; readonly close: () => void };

/** The mode a file a pin makes gets, and whether it follows a link by the file's name. */
type PinOptions = { readonly mode?: number; readonly follow?: boolean };

/** Pins `path` for a call that uses it as `access`. */
export type Pin = (
  path: string,
  access: Access,
  options?: PinOptions,
) => Pinned;

/** Opens what a path names without reading it: it only holds the file. */
const O_PATH = 0o1000_0000;

/** The `statfs` type of the kernel's process files. */
const PROC_FILESYSTEM = 0x9f_a0;

/**
 * The filesystems, as `statfs` names them, only the kernel's process files
 * reach: those themselves (`0x9fa0`, wherever mounted), and the pipes
 * (`0x50495045`), sockets (`0x534f434b`) and anonymous files (`0x09041934`)
 * a link of theirs reopens. A pipe or socket made in a folder is its folder's.
 */
const PROCESS_FILESYSTEMS = new Set([
  PROC_FILESYSTEM,
  0x50_49_50_45,
  0x53_4f_43_4b,
  0x09_04_19_34,
]);

/**
 * The kernel's files under `/proc` about the system, not a process, that a
 * package may read (`is-wsl` reads `version`): none holds a variable, memory
 * or a descriptor.
 */
const SYSTEM_FILES = new Set([
  "/proc/cpuinfo",
  "/proc/loadavg",
  "/proc/meminfo",
  "/proc/uptime",
  "/proc/version",
]);

/**
 * A process's status line, which a package may read too (the Electron host's
 * single-instance lock reads its holder's start time): its name, state and
 * counts, no variable, memory or descriptor.
 */
const STATUS_FILE = /^\/proc\/[1-9][0-9]*\/stat$/u;

/** Whether `path`, with every link resolved, is a file under `/proc` a package may read. */
const isSystemFile = (path: string | undefined) =>
  path !== undefined && (SYSTEM_FILES.has(path) || STATUS_FILE.test(path));

/** The most links a path's resolution follows, as the kernel's. */
const MAX_LINKS = 40;

/** The most times a pin opens a file its own name doesn't reach. */
const REOPENS = 5;

/**
 * The descriptors pins hold now. `fs`'s members that take a descriptor
 * refuse these, so no package closes one and swaps in another file while a
 * call still reaches it by its number.
 */
const heldNow = new Set<number>();

/** Whether `fd` is one a pin holds now. */
export const isPinned = (fd: unknown) =>
  typeof fd === "number" && heldNow.has(fd);

/** The path that reaches what descriptor `fd` holds. */
const fdPath = (fd: number) => `/proc/self/fd/${fd}`;

/** Whether `path`, with every link resolved, is under `/proc`. */
const inProc = (path: string) => path === "/proc" || path.startsWith("/proc/");

/** The error a call gives for a file that exists already, as Node's. */
const exists = (path: string) =>
  Object.assign(new Error(`EEXIST: file already exists, open '${path}'`), {
    code: "EEXIST",
    errno: -osConstants.errno.EEXIST,
    path,
    syscall: "open",
  });

/** The error a call gives a descriptor it can't use, as Node's. */
export const badDescriptor = () =>
  Object.assign(new Error("EBADF: bad file descriptor"), {
    code: "EBADF",
    errno: -osConstants.errno.EBADF,
  });

/**
 * `path` as the kernel resolves it, links and `..` through them (Bun's
 * `realpathSync` drops `..` by the text): the name of the file it opens.
 */
const kernelPath = (path: string): string => {
  const fd = openSync(path, O_PATH);
  try {
    return readlinkSync(fdPath(fd));
  } finally {
    closeSync(fd);
  }
};

/** The error a call gives for a file that doesn't exist, as Node's. */
const missing = (path: string) =>
  Object.assign(new Error(`ENOENT: no such file or directory, '${path}'`), {
    code: "ENOENT",
    errno: -osConstants.errno.ENOENT,
    path,
  });

/** `name` from `folder`, unchanged when absolute: its `..` left to the kernel. */
const joined = (folder: string, name: string) =>
  isAbsolute(name) ? name : `${folder}/${name}`;

/** The error `fs` gives an argument of the wrong type. */
const wrongType = (message: string) =>
  Object.assign(new TypeError(message), { code: "ERR_INVALID_ARG_TYPE" });

/**
 * `path` with every link resolved, its folder's for one that doesn't exist.
 * A link the process's files give that names no path (`pipe:[…]`) is under
 * `/proc`, as is one to a file that doesn't exist: it stops at its first
 * link under `/proc`.
 */
const resolvedPath = (path: string, links = 0): string => {
  let real: string;
  try {
    real = kernelPath(path);
  } catch (error) {
    if ((error as { code?: unknown }).code !== "ENOENT") {
      throw error;
    }
    if (path === dirname(path)) {
      return path;
    }
    const folder = resolvedPath(dirname(path), links);
    const name = basename(path);
    if (name === "." || name === "..") {
      // Its folder is missing, as the kernel finds it.
      throw missing(path);
    }
    const named = resolve(folder, name);
    let target: string;
    try {
      target = readlinkSync(path);
    } catch {
      // Not a link: the missing file itself.
      return named;
    }
    if (inProc(folder)) {
      return named;
    } else if (links >= MAX_LINKS) {
      throw Object.assign(
        new Error(`ELOOP: too many symbolic links encountered, '${path}'`),
        { code: "ELOOP", errno: -osConstants.errno.ELOOP, path },
      );
    }
    return resolvedPath(joined(folder, target), links + 1);
  }
  return isAbsolute(real) ? real : "/proc";
};

/**
 * Pins the files package code names: a process file it reaches, by its path
 * or by the file it opens, is given to `named`, which throws to refuse it.
 *
 * `resolved` gives a path with its links resolved. That check, by name,
 * catches a process path that reopens a file the host holds open
 * (`/proc/self/fd/<n>`); the check of the open file's filesystem can't, and
 * is the one no link swapped in between can dodge.
 */
export const filePinner =
  (
    named: (path: string) => void,
    resolved: (path: string) => string = resolvedPath,
  ): Pin =>
  (path, access, { mode = 0o666, follow = true } = {}) => {
    if (path === "") {
      throw missing(path);
    }
    // Its `..` followed by the kernel, through links, not by its text.
    const absolute = joined(process.cwd(), path);
    // Named once, whichever check finds it.
    const namesAFolder =
      absolute.endsWith("/") && (access === "write" || access === "new");
    const real = namesAFolder ? undefined : resolved(absolute);
    // Read only, and checked again by the file it opens.
    const systemFile = access === "read" && isSystemFile(real);
    const byName = real !== undefined && inProc(real) && !systemFile;
    if (byName) {
      named(absolute);
    }
    /**
     * Holds `fd`, checked. One its own name doesn't reach is opened again
     * by `reopen`, a few times, before it's named: another program may have
     * just replaced the file, as saving it does; a reopened process file
     * fails every time.
     */
    const held = (fd: number, reopen?: () => number): Pinned => {
      let current = fd;
      for (let tries = 1; ; tries++) {
        const pinned = current;
        heldNow.add(pinned);
        const close = () => {
          heldNow.delete(pinned);
          closeSync(pinned);
        };
        let again = false;
        try {
          if (!byName) {
            const type = statfsSync(fdPath(pinned)).type;
            // The very system file named, whatever link reached it.
            const processFile =
              PROCESS_FILESYSTEMS.has(type) &&
              !(
                systemFile &&
                type === PROC_FILESYSTEM &&
                readlinkSync(fdPath(pinned)) === real
              );
            const reached = processFile || reachedByName(pinned);
            again = !reached && reopen !== undefined && tries < REOPENS;
            if (!again && (processFile || !reached)) {
              named(absolute);
            }
          }
        } catch (error) {
          close();
          throw error;
        }
        if (!again) {
          return { close, path: fdPath(pinned) };
        }
        // Closed once, here: a reopen that throws leaves nothing open.
        close();
        current = (reopen as () => number)();
      }
    };
    const open = () =>
      openSync(absolute, O_PATH | (follow ? 0 : constants.O_NOFOLLOW));
    if (namesAFolder) {
      // No file to make, whether one's there or not: its folder is checked,
      // as `held` checks any, then the call refused as the kernel would.
      return held(made(absolute, held, mode, true));
    }
    let fd: number;
    try {
      fd = open();
    } catch (error) {
      if (
        (error as { code?: unknown }).code !== "ENOENT" ||
        access === "read" ||
        access === "change"
      ) {
        throw error;
      }
      // Through a link to a missing file, the file it names, as the call
      // would; `new` never follows one, as `O_EXCL` doesn't.
      const link =
        follow &&
        access === "write" &&
        lstatSync(absolute, { throwIfNoEntry: false })?.isSymbolicLink() ===
          true;
      return held(
        made(
          link ? resolved(absolute) : absolute,
          held,
          mode,
          link && namesFolder(absolute),
        ),
      );
    }
    if (access === "new") {
      closeSync(fd);
      throw exists(absolute);
    }
    return held(fd, open);
  };

/** Whether the chain of links from `path` ends naming a folder (`missing/`). */
const namesFolder = (path: string): boolean => {
  let current = path;
  for (let links = 0; links < MAX_LINKS; links++) {
    if (
      lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink() !== true
    ) {
      return false;
    }
    const target = readlinkSync(current);
    if (target.endsWith("/")) {
      return true;
    }
    current = joined(dirname(current), target);
  }
  return false;
};

/**
 * Whether the file `fd` holds is the one its own name reaches now. One a
 * process link reopened (a file the host holds, its name since removed) is
 * not, though it be on any filesystem. The name is walked a part at a time,
 * following no link: the kernel's name for a file has none, so none planted
 * at it (`<name> (deleted)`, back to the descriptor) passes.
 */
const reachedByName = (fd: number): boolean => {
  const name = readlinkSync(fdPath(fd));
  if (!isAbsolute(name)) {
    return false;
  }
  const held = fstatSync(fd, { bigint: true });
  const parts = name.split("/").filter((part) => part !== "");
  let at = openSync("/", O_PATH | constants.O_DIRECTORY);
  try {
    for (const [index, part] of parts.entries()) {
      let next: number;
      try {
        next = openSync(`${fdPath(at)}/${part}`, O_PATH | constants.O_NOFOLLOW);
      } catch {
        return false;
      }
      closeSync(at);
      at = next;
      const reached = fstatSync(at, { bigint: true });
      const last = index === parts.length - 1;
      // A link only as the last part, and only when it's the one held.
      if (
        last
          ? reached.isSymbolicLink() !== held.isSymbolicLink()
          : !reached.isDirectory()
      ) {
        return false;
      }
    }
    const reached = fstatSync(at, { bigint: true });
    return reached.dev === held.dev && reached.ino === held.ino;
  } finally {
    closeSync(at);
  }
};

/**
 * Makes the missing file `path` in its folder, once that is checked: never
 * through a link by its name, so none planted after the check is followed.
 */
const made = (
  path: string,
  held: (fd: number) => Pinned,
  mode: number,
  folderNamed: boolean,
): number => {
  const folder = held(openSync(dirname(path), O_PATH | constants.O_DIRECTORY));
  try {
    if (folderNamed) {
      // Named as a folder (`new/`): no file is made, its folder found first.
      throw Object.assign(
        new Error(`EISDIR: illegal operation on a directory, open '${path}'`),
        { code: "EISDIR", errno: -osConstants.errno.EISDIR, path },
      );
    }
    return openSync(
      `${folder.path}/${basename(path)}`,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      mode,
    );
  } finally {
    folder.close();
  }
};

/**
 * A file argument's path as `fs` reads it, copied; a descriptor as it is,
 * and a file handle's (`fs/promises`'s) as its number, read once.
 */
const pathOf = (value: unknown): string | number => {
  if (typeof value === "string" || typeof value === "number") {
    return value;
  } else if (value instanceof String) {
    return String(value);
  } else if (value instanceof Uint8Array) {
    return new TextDecoder("utf-8", { fatal: true }).decode(value);
  } else if (value instanceof URL) {
    return fileURLToPath(String(value));
  } else if (typeof value === "object" && value !== null) {
    const { fd } = value as { fd?: unknown };
    if (typeof fd === "number") {
      return fd;
    }
  }
  throw wrongType(
    'The "path" argument must be of type string or an instance of Buffer or URL.',
  );
};

/** A file mode as `fs` reads it: a number, or octal digits; `0o666` when none. */
const modeOf = (mode: unknown): number => {
  if (mode === undefined || mode === null) {
    return 0o666;
  } else if (typeof mode === "number" && Number.isInteger(mode)) {
    return mode;
  } else if (typeof mode === "string" && /^[0-7]+$/u.test(mode)) {
    return Number.parseInt(mode, 8);
  }
  throw wrongType(
    'The "mode" argument must be an integer or a string of octal digits.',
  );
};

/** How a call that opens with `flags` uses its file, and the flags it's given once pinned. */
type Opening = {
  readonly access: Access;
  readonly options: PinOptions;
  readonly flags: string | number;
};

/** How a call opening with `flags` (`fallback` when none) and making files `mode` uses its file. */
const opening = (flags: unknown, fallback: string, mode: unknown): Opening => {
  const given = flags ?? fallback;
  const madeMode = modeOf(mode);
  if (typeof given === "number") {
    const creates = (given & constants.O_CREAT) !== 0;
    const writes =
      (given &
        (constants.O_WRONLY |
          constants.O_RDWR |
          constants.O_TRUNC |
          constants.O_APPEND)) !==
      0;
    let access: Access = "read";
    if (creates && (given & constants.O_EXCL) !== 0) {
      access = "new";
    } else if (creates) {
      access = "write";
    } else if (writes) {
      access = "change";
    }
    return {
      access,
      // The pin makes the file and follows no link, as these ask.
      flags: given & ~constants.O_EXCL & ~constants.O_NOFOLLOW,
      options: {
        follow: (given & constants.O_NOFOLLOW) === 0,
        mode: madeMode,
      },
    };
  } else if (typeof given === "string") {
    let access: Access = "read";
    if (given.includes("x")) {
      access = "new";
    } else if (/[aw]/u.test(given)) {
      access = "write";
    } else if (given.includes("+")) {
      access = "change";
    }
    return {
      access,
      flags: given.replace("x", ""),
      options: { mode: madeMode },
    };
  }
  throw wrongType('The "flags" argument must be of type string or number.');
};

/** An options argument as `fs` reads it, copied: an object, or an encoding's name. */
const optionsOf = (value: unknown): Record<string, unknown> => {
  if (typeof value === "object" && value !== null) {
    return { ...value };
  }
  return value === undefined ? {} : { encoding: value };
};

/** A file pinned for a call, and the argument that named it. */
type PinnedArgument = { readonly index: number; readonly pinned: Pinned };

/** One call's pinned files, and its arguments with each one's pinned path in its place. */
type Pinning = {
  readonly args: unknown[];
  readonly pins: readonly PinnedArgument[];
};

/** `fs`'s functions that write a whole file, and the flags each opens with. */
const WRITES: Readonly<Record<string, string>> = {
  appendFile: "a",
  appendFileSync: "a",
  writeFile: "w",
  writeFileSync: "w",
};

/** `fs`'s functions that open a file and give a descriptor or handle. */
const OPENS = new Set(["open", "openSync"]);

/** `fs`'s functions that read a whole file. */
const READS = new Set(["readFile", "readFileSync"]);

/** `fs`'s functions that cut a file to a length. */
const TRUNCATES = new Set(["truncate", "truncateSync"]);

/** `fs`'s functions that copy one file to another. */
const COPIES = new Set(["copyFile", "copyFileSync"]);

/** `fs`'s streams, by their makers. */
const STREAMS = new Set([
  "FileReadStream",
  "FileWriteStream",
  "ReadStream",
  "WriteStream",
  "createReadStream",
  "createWriteStream",
]);

/**
 * `fs`'s members (and `fs/promises`'s) that take a descriptor first: as
 * they are, but on one a pin holds.
 */
export const FILE_DESCRIPTORS = new Set([
  "close",
  "closeSync",
  "fchmod",
  "fchmodSync",
  "fchown",
  "fchownSync",
  "fdatasync",
  "fdatasyncSync",
  "fstat",
  "fstatSync",
  "fsync",
  "fsyncSync",
  "ftruncate",
  "ftruncateSync",
  "futimes",
  "futimesSync",
  "read",
  "readSync",
  "readv",
  "readvSync",
  "write",
  "writeSync",
  "writev",
  "writevSync",
]);

/**
 * `fs`'s members (and `fs/promises`'s, by the same names) that reach no
 * file's content by its name: they act on the name alone
 * (`rename`, `rm`, `stat`), or are a class or a constant. One on no list here
 * and not pinned is checked as `native`, so one a Bun upgrade adds is
 * reported until it is reviewed. `cp` is: it follows links in the tree it
 * copies to, which another call can plant mid-copy.
 */
export const HARMLESS_FS = new Set([
  "Dir",
  "Dirent",
  "F_OK",
  "R_OK",
  "Stats",
  "W_OK",
  "X_OK",
  "_toUnixTimestamp",
  "access",
  "accessSync",
  "chmod",
  "chmodSync",
  "chown",
  "chownSync",
  "constants",
  "exists",
  "existsSync",
  "glob",
  "globSync",
  "lchmod",
  "lchmodSync",
  "lchown",
  "lchownSync",
  "link",
  "linkSync",
  "lstat",
  "lstatSync",
  "lutimes",
  "lutimesSync",
  "mkdir",
  "mkdirSync",
  "mkdtemp",
  "mkdtempDisposable",
  "mkdtempDisposableSync",
  "mkdtempSync",
  "opendir",
  "opendirSync",
  "readdir",
  "readdirSync",
  "readlink",
  "readlinkSync",
  "realpath",
  "realpathSync",
  "rename",
  "renameSync",
  "rm",
  "rmSync",
  "rmdir",
  "rmdirSync",
  "stat",
  "statSync",
  "statfs",
  "statfsSync",
  "symlink",
  "symlinkSync",
  "unlink",
  "unlinkSync",
  "unwatchFile",
  "utimes",
  "utimesSync",
  "watch",
  "watchFile",
]);

/** Whether `member` of `fs` (or `fs/promises`) is one `fileCall` pins the files of. */
export const pinsFiles = (member: string) =>
  member in WRITES ||
  STREAMS.has(member) ||
  OPENS.has(member) ||
  READS.has(member) ||
  TRUNCATES.has(member) ||
  COPIES.has(member) ||
  member === "openAsBlob";

/** Closes each of a call's pinned files. */
const closeAll = (pins: readonly PinnedArgument[]) => {
  for (const { pinned } of pins) {
    pinned.close();
  }
};

/** Pins each file `args` name for `member`, closing those pinned if one throws. */
const pinning = (
  pin: Pin,
  member: string,
  args: readonly unknown[],
): Pinning => {
  const copied = [...args];
  const pins: PinnedArgument[] = [];
  /** Pins argument `index`, when a path, putting its pinned path in its place. */
  const at = (index: number, access: Access, options?: PinOptions) => {
    const path = pathOf(copied[index]);
    if (isPinned(path)) {
      throw badDescriptor();
    }
    copied[index] = path;
    if (typeof path === "string") {
      const pinned = pin(path, access, options);
      pins.push({ index, pinned });
      copied[index] = pinned.path;
    }
  };
  try {
    if (READS.has(member)) {
      at(0, "read");
    } else if (TRUNCATES.has(member)) {
      at(0, "change");
    } else if (member in WRITES) {
      // A callback in the options' place leaves them as they default.
      const options =
        typeof copied[2] === "function" ? undefined : optionsOf(copied[2]);
      const opened = opening(
        options?.flag,
        WRITES[member] as string,
        options?.mode,
      );
      if (options !== undefined) {
        copied[2] = { ...options, flag: opened.flags };
      }
      at(0, opened.access, opened.options);
    } else if (OPENS.has(member)) {
      const flags = typeof copied[1] === "function" ? undefined : copied[1];
      const mode = typeof copied[2] === "function" ? undefined : copied[2];
      const opened = opening(flags, "r", mode);
      if (flags !== undefined) {
        copied[1] = opened.flags;
      }
      at(0, opened.access, opened.options);
    } else if (COPIES.has(member)) {
      const mode = copied[2];
      const exclusive =
        typeof mode === "number" && (mode & constants.COPYFILE_EXCL) !== 0;
      if (typeof mode === "number") {
        copied[2] = mode & ~constants.COPYFILE_EXCL;
      }
      at(0, "read");
      // Made private: the copy then takes the source's mode, as it would.
      at(1, exclusive ? "new" : "write", { mode: 0o600 });
    }
    return { args: copied, pins };
  } catch (error) {
    closeAll(pins);
    throw error;
  }
};

/**
 * Calls `real`, `fs`'s (or `fs/promises`'s, with `promise`) `member`, with
 * each file it names pinned: a process file is given to the pin's check, and
 * the call reaches only the file checked.
 */
export const fileCall = (
  pin: Pin,
  member: string,
  real: (...args: unknown[]) => unknown,
  self: unknown,
  args: readonly unknown[],
  promise: boolean,
  newTarget?: unknown,
): unknown => {
  if (STREAMS.has(member)) {
    return stream(member, real, args, newTarget, self);
  } else if (member === "openAsBlob") {
    return blob(pin, args);
  }
  const answersLater = !promise && !member.endsWith("Sync");
  // Bun calls the first function after the path back, ignoring any after.
  const first = args.findIndex(
    (arg, index) => index > 0 && typeof arg === "function",
  );
  const given = pinning(
    pin,
    member,
    answersLater && first !== -1 ? args.slice(0, first + 1) : args,
  );
  const callback = given.args.at(-1);
  const calledBack = answersLater && typeof callback === "function";
  const called = calledBack
    ? [
        ...given.args.slice(0, -1),
        // Closed once the call answers, before its callback runs.
        (error: unknown, ...results: unknown[]) => {
          closeAll(given.pins);
          Reflect.apply(callback, undefined, [error, ...results]);
        },
      ]
    : given.args;
  let result: unknown;
  try {
    result = Reflect.apply(real, self, called);
  } catch (error) {
    closeAll(given.pins);
    throw error;
  }
  if (promise) {
    return (result as Promise<unknown>).then(
      (value) => {
        closeAll(given.pins);
        if (member === "open") {
          guardHandles(value);
        }
        return value;
      },
      (error: unknown) => {
        closeAll(given.pins);
        throw error;
      },
    );
  } else if (!calledBack) {
    closeAll(given.pins);
  }
  return result;
};

/**
 * A stream `member` makes: one that opens its file through `self`, the `fs`
 * that pins, whatever path it's later given (`_construct` reopens
 * `this.path`), unless the caller gives an `fs` of its own, whose opening
 * can reach no file but through what it's given.
 */
const stream = (
  member: string,
  real: (...args: unknown[]) => unknown,
  args: readonly unknown[],
  newTarget: unknown,
  self: unknown,
): unknown => {
  const given = optionsOf(args[1]);
  const options = { ...given, fs: given.fs ?? self };
  return member.startsWith("create")
    ? Reflect.apply(real, undefined, [args[0], options])
    : Reflect.construct(
        real,
        [args[0], options],
        (newTarget ?? real) as new (
          ...args: unknown[]
        ) => unknown,
      );
};

/** `openAsBlob`'s blob of its file: read now, through the pin, so it holds no path to read later. */
const blob = (pin: Pin, args: readonly unknown[]): Promise<Blob> => {
  const path = pathOf(args[0]);
  const options = optionsOf(args[1]);
  if (typeof path !== "string") {
    throw wrongType('The "path" argument must be of type string or URL.');
  }
  return Promise.resolve().then(() => {
    const pinned = pin(path, "read");
    try {
      return new Blob([readFileSync(pinned.path)], {
        type: typeof options.type === "string" ? options.type : "",
      });
    } finally {
      pinned.close();
    }
  });
};
