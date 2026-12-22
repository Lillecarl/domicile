// Files and directories on the machine running the desktop, which the
// compositor reads and writes for the shell. See docs/SHELL-SYSTEM-ACCESS.md.

import type { DomicileFileSearch, DomicileHost } from "../domicile-host";
import type { System } from "./system-calls";

export type FileSearch = DomicileFileSearch;

/** A relative path starts at the home. Refused while the desktop is locked. */
export type Files = {
  /** The whole file, or `length` bytes from `offset`: fewer at its end. */
  read: System["readFile"];
  /** The whole file, as UTF-8 text. */
  readText: System["readTextFile"];
  /**
   * Write the whole file, or replace it. Atomic by default: a reader never sees
   * half a file. Pass `atomic: false` under `/sys` and `/proc`, which allow no
   * other write.
   */
  write: System["writeFile"];
  /**
   * Create one directory. Fails `SystemErrorKind.AlreadyExists` if anything has
   * the name.
   */
  createDir: System["createDir"];
  /** What the directory at `path` holds, one level deep. */
  readDir: System["readDir"];
  /**
   * What is at `path`, following links: its type, size, modified time and real
   * path.
   */
  stat: System["stat"];
  /**
   * Hear each change to the file or directory at `path`, until canceled. Under
   * `/sys`, use {@link Files.watchDevices}: the kernel reports no changes to
   * files there.
   */
  watch: System["watch"];
  /**
   * The kernel's changes to the devices of `subsystems`, as `/sys/class` names
   * them (`sound`, `power_supply`): one added, removed or changed, and for `net`
   * a link going up or down too. Each item is the subsystem that changed. Works
   * while the desktop is locked, as reads under `/sys` do.
   */
  watchDevices: System["watchDevices"];
  /**
   * What in the compositor's index of the home matches `query`. A newer
   * search rejects the older with an AbortError.
   */
  search: (query: string) => Promise<FileSearch>;
};

export type FileCalls = Pick<
  System,
  | "createDir"
  | "readDir"
  | "readFile"
  | "readTextFile"
  | "stat"
  | "watch"
  | "watchDevices"
  | "writeFile"
>;

export const files = (
  host: Pick<DomicileHost, "searchFiles">,
  calls: FileCalls,
): Files => ({
  ...fileCalls(calls),
  search: (query) => host.searchFiles(query),
});

/** The file calls, which an app module has too. */
export const fileCalls = (calls: FileCalls): Omit<Files, "search"> => ({
  createDir: (path) => calls.createDir(path),
  read: (path, range) => calls.readFile(path, range),
  readDir: (path) => calls.readDir(path),
  readText: (path) => calls.readTextFile(path),
  stat: (path) => calls.stat(path),
  watch: (path) => calls.watch(path),
  watchDevices: (subsystems) => calls.watchDevices(subsystems),
  write: (path, data, options) => calls.writeFile(path, data, options),
});
