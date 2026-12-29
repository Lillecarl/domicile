// Electron's single-instance lock, `app.requestSingleInstanceLock`, which
// answers synchronously. The first instance writes a lock in the app's
// `userData` naming itself; a later one finds it held, leaves its launch in
// the inbox beside it for the first's `second-instance`, and is told no.

import type { FSWatcher } from "node:fs";
import {
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  watch,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

/** What a later instance hands the first: `second-instance`'s arguments. */
export type SecondInstance = {
  readonly argv: readonly string[];
  readonly workingDirectory: string;
  readonly additionalData: unknown;
};

/** In `userData`. Not Chromium's names, which the app's own Electron owns. */
export const LOCK = "DomicileSingletonLock";
export const INBOX = "DomicileSingletonInbox";

/**
 * A running process, as `/proc` names it: its pid and its start time, so a pid
 * used again by another process doesn't hold the lock. One that ended is none,
 * though `/proc` has it until its parent asks how it went.
 */
const identity = (pid: number) => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // Fields 3 and 22, after the command name, which may hold spaces.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return fields[0] === "Z" ? undefined : `${pid} ${fields[19]}`;
  } catch {
    return undefined;
  }
};

/**
 * The lock for the app whose `userData` is `dir()`. `heard` gets each later
 * instance's launch while this one holds it.
 */
export const createSingleInstanceLock = (
  dir: () => string,
  heard: (launch: SecondInstance) => void,
  self = process.pid,
  link = linkSync,
) => {
  let watcher: FSWatcher | undefined;
  let held: string | undefined;

  const readInbox = (inbox: string) => {
    for (const name of readdirSync(inbox).sort()) {
      if (name.endsWith(".json")) {
        const path = join(inbox, name);
        const launch = JSON.parse(readFileSync(path, "utf8")) as SecondInstance;
        rmSync(path);
        heard(launch);
      }
    }
  };

  return {
    has: () => held !== undefined,
    release: () => {
      watcher?.close();
      watcher = undefined;
      if (held !== undefined) {
        rmSync(held, { force: true });
      }
      held = undefined;
    },
    /** Takes the lock, or leaves `launch` for the instance holding it and answers false. */
    request: (launch: SecondInstance): boolean => {
      if (held !== undefined) {
        return true;
      }
      const userData = dir();
      const lock = join(userData, LOCK);
      const inbox = join(userData, INBOX);
      mkdirSync(inbox, { recursive: true });
      const mine = identity(self);
      if (mine === undefined) {
        throw new Error(
          `can't read /proc/${self}/stat to take the single-instance lock`,
        );
      }
      if (!isTaken({ inbox, link, lock, mine, self })) {
        const name = `${Date.now()}-${self}`;
        writeFileSync(join(inbox, `${name}.tmp`), JSON.stringify(launch));
        renameSync(join(inbox, `${name}.tmp`), join(inbox, `${name}.json`));
        return false;
      }
      held = lock;
      watcher = watch(inbox, () => readInbox(inbox));
      // One launched since this took the lock left its launch before the
      // watch; the app hears it once it listens.
      setImmediate(() => {
        if (held !== undefined) {
          readInbox(inbox);
        }
      });
      return true;
    },
  };
};

/**
 * Takes the lock at `lock` for `mine`, process `self`'s identity, unless a
 * running instance holds it. Of several that try at once, one takes it: `link`
 * makes one only where nothing is. The launches in `inbox` go when none holds
 * it: they were for an instance that is gone.
 */
const isTaken = ({
  inbox,
  link,
  lock,
  mine,
  self,
}: {
  inbox: string;
  link: typeof linkSync;
  lock: string;
  mine: string;
  self: number;
}): boolean => {
  const own = `${lock}.${self}`;
  try {
    writeFileSync(own, mine);
    for (;;) {
      const holder = readIfThere(lock);
      if (holder === mine) {
        // NFS may say a link it made was there: it asks its server twice.
        return true;
      } else if (holder !== undefined && isRunning(holder)) {
        return false;
      }
      for (const name of readdirSync(inbox)) {
        rmSync(join(inbox, name), { force: true });
      }
      if (holder !== undefined) {
        setAside(lock, `${own}.old`, link);
      }
      if (isPlaced(own, lock, link)) {
        return true;
      }
    }
  } finally {
    // A full disk may have refused it.
    rmSync(own, { force: true });
  }
};

/**
 * Moves the lock of an instance that is gone from `lock` to `aside`, and
 * removes it. An instance may have taken the lock since it was read: its lock
 * goes back.
 */
const setAside = (lock: string, aside: string, link: typeof linkSync) => {
  try {
    renameSync(lock, aside);
  } catch (error) {
    // Another instance moved it first.
    if (codeOf(error) === "ENOENT") {
      return;
    }
    throw error;
  }
  if (isRunning(readFileSync(aside, "utf8").trim())) {
    isPlaced(aside, lock, link);
  }
  rmSync(aside);
};

/**
 * Puts the file `from` at `to` too, unless something is there. A link has all
 * it says at once. Where the file system has none, as FAT, a new file does.
 */
const isPlaced = (from: string, to: string, link: typeof linkSync) =>
  isNew(() => {
    try {
      link(from, to);
    } catch (error) {
      if (NO_LINKS.has(codeOf(error))) {
        writeFileSync(to, readFileSync(from), { flag: "wx" });
      } else {
        throw error;
      }
    }
  });

/** Linux's errors for a link on a file system without them. */
const NO_LINKS = new Set<string | undefined>(["ENOSYS", "ENOTSUP", "EPERM"]);

/** Whether `make` made its file, rather than finding one there. */
const isNew = (make: () => void) => {
  try {
    make();
    return true;
  } catch (error) {
    if (codeOf(error) === "EEXIST") {
      return false;
    }
    throw error;
  }
};

/** What the file at `path` holds, or nothing when there is none. */
const readIfThere = (path: string) => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch (error) {
    if (codeOf(error) === "ENOENT") {
      return undefined;
    }
    throw error;
  }
};

/** Whether the process that `holder` names still runs. */
const isRunning = (holder: string) =>
  identity(Number(holder.split(" ")[0])) === holder;

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;
