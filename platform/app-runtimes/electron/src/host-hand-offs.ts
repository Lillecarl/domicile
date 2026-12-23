// The Electron host's hand-offs of host power to the app: each function here
// is one, and does nothing else. Each builds or names what it hands on itself
// and takes nothing that could change it, so its text here is what the gate
// pins. The security gate lets no other file hand host power on, lets only
// main.ts and utility-process-child.ts import this one, and holds these files
// and the one this hands that power to (uncaught-errors.ts) for a signature.

import type { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { runInThisContext } from "node:vm";
import type { Network } from "./electron/network.ts";
import { electronProcess } from "./electron/process.ts";
import { HOST_NODE_ENV } from "./host-node-args.ts";
import { keepRunningOnUncaughtErrors } from "./uncaught-errors.ts";

/**
 * Where a served module's source finds it, on `process`, which the app shares
 * with the host: a key no script names by chance.
 */
const SERVED = Symbol.for("domicile.electron-host.served-modules");

/**
 * `child_process` as the app gets it: Node's, with Electron's `fork`, which
 * starts its child as Node (Electron's lib/node/init wraps it so), adding
 * HOST_NODE_ENV to the env the app gives it, or `process.env`: the engine's
 * program is the browser without ELECTRON_RUN_AS_NODE. Made in the app's own
 * module, outside every compartment, so the app holds Node's own functions,
 * as its other built-ins: never the host's views of them, which would check
 * the app's calls against the host's policy.
 */
const CHILD_PROCESS = [
  'const childProcess = process.getBuiltinModule("node:child_process");',
  `const asNode = ${JSON.stringify(HOST_NODE_ENV)};`,
  "const fork = (modulePath, args, options) => {",
  "  const [argv, given] = Array.isArray(args) ? [args, options] : [[], args ?? options];",
  "  // Node's own fork reports arguments of the wrong type.",
  '  if (given != null && (typeof given !== "object" || Array.isArray(given))) return childProcess.fork(modulePath, args, options);',
  "  return childProcess.fork(modulePath, argv, {",
  "    ...given,",
  "    env: { ...(given?.env ?? process.env), ...asNode },",
  "  });",
  "};",
  "module.exports = { ...childProcess, fork };",
].join("\n");
const CHILD_PROCESS_NAMES = new Set(["child_process", "node:child_process"]);

/**
 * The `fetch` and `WebSocket` of the app's realm, as code outside every
 * compartment has them, so what goes out with them isn't checked against the
 * host's policy.
 */
const NETWORK = [
  "(({ fetch, WebSocket }) => ({",
  "  connect: (url, options) => new WebSocket(url, options),",
  "  fetch: (input, init) => fetch(input, init),",
  "}))(globalThis)",
].join("\n");

/** A served module's URL, by its format and name. */
const SERVED_URL = /^domicile-electron:(commonjs|module)\/(.+)$/;

/** The URL a served module loads from, as `require` or `import` asks for it. */
const servedUrl = (format: "commonjs" | "module", name: string) =>
  `domicile-electron:${format}/${encodeURIComponent(name)}`;

/** The module that makes CHILD_PROCESS, which its other names load. */
const CHILD_PROCESS_URL = servedUrl("commonjs", "child_process");

/**
 * `child_process` as `import` gets it: CHILD_PROCESS's module, so `require`
 * and `import` get one `fork`, with Node's own names, each its member (its
 * import of `node:child_process` goes to Node: see the resolve hook).
 */
const CHILD_PROCESS_ESM = [
  `import served from ${JSON.stringify(CHILD_PROCESS_URL)};`,
  'export * from "node:child_process";',
  "export default served;",
  "export const fork = served.fork;",
].join("\n");

/**
 * Answers the app's `require` and `import` of each of `modules`' names with
 * its object, and of `child_process` with CHILD_PROCESS, as Electron's own
 * `electron` module and its built-ins are answered, through Node's module
 * hooks; `aliases` send a name to one of Node's own modules (`original-fs` to
 * `node:fs`). The app's own `module.registerHooks` chains after these.
 */
export const serveModules = (
  modules: Readonly<Record<string, object>>,
  aliases: Readonly<Record<string, string>>,
): void => {
  const served = new Map(Object.entries(modules));
  const named = new Map(Object.entries(aliases));
  Object.defineProperty(process, SERVED, {
    value: (name: string) => served.get(name),
  });
  registerHooks({
    load: (url, context, next) => {
      const match = SERVED_URL.exec(url);
      const name = decodeURIComponent(match?.[2] ?? "");
      // Only what the resolve hook below sent here: any other URL is Node's.
      if (
        match === null ||
        !(served.has(name) || CHILD_PROCESS_NAMES.has(name))
      ) {
        return next(url, context);
      }
      const format = match[1];
      if (url === CHILD_PROCESS_URL) {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: CHILD_PROCESS,
        };
      } else if (CHILD_PROCESS_NAMES.has(name)) {
        return format === "commonjs"
          ? {
              format: "commonjs",
              shortCircuit: true,
              // One module, whichever name asks: one `fork`.
              source: `module.exports = require(${JSON.stringify(CHILD_PROCESS_URL)});`,
            }
          : { format: "module", shortCircuit: true, source: CHILD_PROCESS_ESM };
      }
      const value = `process[Symbol.for(${JSON.stringify(SERVED.description)})](${JSON.stringify(name)})`;
      // Each member its own export, by its name as a string, whatever it is.
      const members = Object.keys(served.get(name) ?? {})
        .filter((key) => key !== "default")
        .map((key, index) => ({
          key: JSON.stringify(key),
          local: `m${index}`,
        }));
      return format === "commonjs"
        ? {
            format: "commonjs",
            shortCircuit: true,
            source: `module.exports = ${value};`,
          }
        : {
            format: "module",
            shortCircuit: true,
            source: [
              `const served = ${value};`,
              "export default served;",
              ...members.map(
                ({ key, local }) => `const ${local} = served[${key}];`,
              ),
              `export { ${members.map(({ key, local }) => `${local} as ${key}`).join(", ")} };`,
            ].join("\n"),
          };
    },
    resolve: (specifier, context, next) => {
      const alias = named.get(specifier);
      if (SERVED_URL.test(context.parentURL ?? "")) {
        // A served module's own: CHILD_PROCESS_URL, or Node's child_process.
        return SERVED_URL.test(specifier)
          ? { shortCircuit: true, url: specifier }
          : next(specifier, context);
      } else if (alias !== undefined) {
        return next(alias, context);
      } else if (served.has(specifier) || CHILD_PROCESS_NAMES.has(specifier)) {
        return {
          shortCircuit: true,
          url: servedUrl(
            context.conditions.includes("require") ? "commonjs" : "module",
            specifier,
          ),
        };
      } else {
        return next(specifier, context);
      }
    },
  });
};

/**
 * Hands the host NETWORK's, for the app's own requests, which go to any
 * address. Called before the app's code runs, so what it puts in their place
 * isn't what they are.
 */
export const appNetwork = (): Network => runInThisContext(NETWORK);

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
