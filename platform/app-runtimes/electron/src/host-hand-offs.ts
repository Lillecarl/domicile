// The Electron host's hand-offs of host power to the app: each function here
// is one, and does nothing else. Each builds or names what it hands on itself
// and takes nothing that could change it, so its text here is what the gate
// pins. The security gate lets no other file hand host power on, lets only
// main.ts and utility-process-child.ts import this one, and holds these files
// and the ones this hands that power to (module-hooks.ts, uncaught-errors.ts)
// for a signature.

import type { EventEmitter } from "node:events";
import * as fs from "node:fs";
import Module from "node:module";
import { electronProcess } from "./electron/process";
import type { Resolver } from "./module-hooks";
import {
  createImportResolver,
  createRegisterHooks,
  registerModuleHooks,
} from "./module-hooks";
import { keepRunningOnUncaughtErrors } from "./uncaught-errors";

/**
 * Node's module loader's `_resolveFilename`, which an app's
 * `module.registerHooks` swaps (module-hooks.ts): read and written here, so
 * the sandbox sees that write to what every package shares here.
 */
const nodeResolver: Resolver = {
  get _resolveFilename() {
    return (Module as unknown as Resolver)._resolveFilename;
  },
  set _resolveFilename(next) {
    (Module as unknown as Resolver)._resolveFilename = next;
  },
};

/**
 * Gives the app `files` a `node:module` with `registerHooks`, as Node's,
 * and has the hooks resolve through Node's own loader, and answer the
 * files' imports of packages Bun can't find.
 */
export const giveNodeModuleHooks = (
  files: readonly string[],
  warn: (why: string) => void,
): void => {
  const imports = createImportResolver();
  registerModuleHooks(
    files,
    {
      ...Module,
      registerHooks: createRegisterHooks(nodeResolver, warn, imports),
    },
    imports,
  );
};

/**
 * Answers the app's import of `original-fs` with Node's own fs: Electron's
 * fs without its asar reading. The host mirrors the app to plain files, so
 * Node's fs is it.
 */
export const giveOriginalFs = (): void => {
  Bun.plugin({
    name: "original-fs",
    setup: (build) => {
      build.module("original-fs", () => ({
        exports: { ...fs, default: fs },
        loader: "object",
      }));
    },
  });
};

/**
 * Answers a utility process's imports as Electron's would: `electron` (and
 * `electron/utility`) with `net`, which VS Code's shared process imports,
 * and `@vscode/native-watchdog` with a stand-in that watches nothing. VS
 * Code's extension host starts that one to exit when its parent goes, and
 * polls its parent itself too; the real one starts a libuv thread, which
 * crashes Bun. Virtual modules of objects, as `original-fs`, never code.
 */
export const giveUtilityModules = (net: object): void => {
  Bun.plugin({
    name: "electron-utility",
    setup: (build) => {
      for (const name of ["electron", "electron/utility"]) {
        build.module(name, () => ({
          exports: { default: { net }, net },
          loader: "object",
        }));
      }
      const watchdog = { start: (_pid: number) => undefined };
      build.module("@vscode/native-watchdog", () => ({
        exports: { ...watchdog, default: watchdog },
        loader: "object",
      }));
    },
  });
};

/**
 * Adds Electron's main-process members (electron/process.ts: type,
 * resourcesPath and the like) to the app's `process`, as Electron's has them.
 */
export const addMainProcessMembers = (resourcesPath: string): void => {
  Object.assign(process, electronProcess(resourcesPath));
};

/**
 * Gives a utility process Electron's `process.parentPort` and `process.type`,
 * as Electron's own utility processes have them.
 */
export const addUtilityProcessMembers = (parentPort: EventEmitter): void => {
  Object.assign(process, { parentPort, type: "utility" });
};

/** Keeps the app's `process` running past an error it leaves uncaught. */
export const keepProcessRunning = (report: (text: string) => void): void => {
  keepRunningOnUncaughtErrors(process, report);
};
