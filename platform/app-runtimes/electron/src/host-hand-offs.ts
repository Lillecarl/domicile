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

/**
 * `buffer` as the app gets it: Node's, with the `SlowBuffer` Electron's Node
 * still has and Node 25 dropped, as Node made it. jsonwebtoken's
 * buffer-equal-constant-time reads its prototype as it loads. Made in the
 * app's own module, as CHILD_PROCESS is.
 */
const BUFFER = [
  'const buffer = process.getBuiltinModule("node:buffer");',
  "function SlowBuffer(length) { return buffer.Buffer.allocUnsafeSlow(length); }",
  "Object.setPrototypeOf(SlowBuffer.prototype, Uint8Array.prototype);",
  "Object.setPrototypeOf(SlowBuffer, Uint8Array);",
  "module.exports = Object.defineProperties({}, {",
  "  ...Object.getOwnPropertyDescriptors(buffer),",
  "  SlowBuffer: { configurable: true, enumerable: true, value: SlowBuffer, writable: true },",
  "});",
].join("\n");

/**
 * What the app's realm has, outside every compartment:
 *
 * - Electron's own `process._linkedBinding`, which only its internals and
 *   @electron/remote use, in place of Node's, which has nothing linked:
 *   `v8_util` keeps values on an object that its keys don't show, and
 *   `features` says what this Electron has.
 * - A `JSON`, `Math` and `Reflect` the app can add to, as reflect-metadata
 *   does: lockdown froze the ones the compartments keep.
 */
const APP_REALM = [
  // A block, whose names the app's scripts don't see.
  "{",
  "const hidden = new WeakMap();",
  "const v8Util = {",
  "  deleteHiddenValue: (object, key) => { hidden.get(object)?.delete(key); },",
  "  getHiddenValue: (object, key) => hidden.get(object)?.get(key),",
  "  setHiddenValue: (object, key, value) => {",
  "    if (!hidden.has(object)) hidden.set(object, new Map());",
  "    hidden.get(object).set(key, value);",
  "  },",
  "};",
  "const features = {",
  "  isDesktopCapturerEnabled: () => true,",
  "  isViewApiEnabled: () => false,",
  "};",
  "process._linkedBinding = (name) => {",
  '  if (name === "electron_common_v8_util") return v8Util;',
  '  if (name === "electron_common_features") return features;',
  "  throw new Error(`No such binding was linked: ${name}`);",
  "};",
  'for (const name of ["JSON", "Math", "Reflect"]) {',
  "  const members = Object.getOwnPropertyDescriptors(globalThis[name]);",
  "  Object.defineProperty(globalThis, name, {",
  "    configurable: true, value: Object.defineProperties({}, members), writable: true,",
  "  });",
  "}",
  "}",
].join("\n");

/** What only a module that carries @electron/remote's server says. */
const REMOTE = "REMOTE_BROWSER_MEMBER_GET";

/**
 * Where @electron/remote's server, as published or minified in an app's
 * bundle, tells whether member `name` of an object is a method.
 */
const REMOTE_METHOD =
  /(?<![\w$.])(?:(?<plain>[\w$]+)\.get\s*===\s*(?:undefined|void 0)|void 0\s*===\s*(?<minified>[\w$]+)\.get)(?=\s*&&\s*(?:typeof [\w$]+\[[\w$]+\]\s*===?\s*\\?["']function\\?["']|\\?["']function\\?["']\s*===?\s*typeof [\w$]+\[[\w$]+\]))/g;

/**
 * `source` with @electron/remote's server taking an accessor lockdown made for
 * the method it gives (`originalValue` is SES's mark on one). Lockdown makes
 * `Function.prototype.constructor` one, and the page asks for a getter's value
 * at once, not when it is used: the constructor's constructor, forever. What
 * it adds has no quotes, as a bundle may hold the server in a string.
 */
const readingLockdown = (source: string) =>
  source.replaceAll(
    REMOTE_METHOD,
    (test, plain?: string, minified?: string) => {
      const descriptor = plain ?? minified ?? "";
      return `(${test}||${descriptor}.get.originalValue!==void 0)`;
    },
  );

/** What only a module that carries VS Code's ESM `vscode` interceptor says. */
const VSCODE_ESM = "_VSCODE_IMPORT_VSCODE_API";

/**
 * Where VS Code's interceptor registers its loader for an ESM `import` of
 * `vscode`, as compiled or minified, whose private names a release build may
 * mangle.
 */
const VSCODE_ESM_REGISTER =
  /(?<mod>[\w$]+)\.register\(\s*(?<owner>[\w$]+)\.[\w$]+\(\s*\k<owner>\.[\w$]+\s*\)\s*,\s*\{\s*parentURL\s*:\s*import\.meta\.url\s*,\s*data\s*:\s*\{\s*port\s*:\s*(?<port>[\w$]+)\s*,?\s*\}\s*,\s*transferList\s*:\s*\[\s*\k<port>\s*,?\s*\]\s*,?\s*\}\s*,?\s*\)/g;

/**
 * Stands in for the interceptor's `MessageChannel`: its second port registers
 * a resolve hook that asks the first port's `onmessage` at once, until either
 * port closes. On one line, so the app's own lines keep their numbers.
 */
const VSCODE_ESM_CHANNEL = [
  "(() => {",
  "let answer, hooks;",
  "const close = () => { hooks?.deregister(); hooks = undefined; };",
  "const port1 = { close, onmessage: null, postMessage: (message) => { answer = message; } };",
  "const resolve = (specifier, context, next) => {",
  'if (specifier !== "vscode" || !context.parentURL) return next(specifier, context);',
  "answer = undefined;",
  "port1.onmessage({ data: { id: 0, url: context.parentURL } });",
  'if (answer === undefined) throw new Error("VS Code did not answer an import of vscode");',
  "return { shortCircuit: true, url: answer.url };",
  "};",
  "const registerWith = (module) => { hooks = module.registerHooks({ resolve }); };",
  "return { port1, port2: { close, registerWith } };",
  "})()",
].join(" ");

/**
 * `source` with VS Code's interceptor answering an ESM `import` of `vscode` in
 * the thread that asks. As written, its loader runs in Node's hooks worker and
 * asks the main thread over a `MessageChannel`. Node 26 holds the main thread
 * until an `import()` is resolved, so neither ever answers.
 */
const answeringVscodeAtOnce = (source: string) =>
  [...source.matchAll(VSCODE_ESM_REGISTER)].reduce(
    (text, { groups }) =>
      text.replaceAll(
        channelTo(groups?.port ?? ""),
        (_match, ports: string) => `${ports}${VSCODE_ESM_CHANNEL}`,
      ),
    source.replaceAll(VSCODE_ESM_REGISTER, "$<port>.registerWith($<mod>)"),
  );

/** Where a `MessageChannel` is made whose second port is named `port`. */
const channelTo = (port: string) => {
  const name = port.replaceAll("$", String.raw`\$`);
  return new RegExp(
    String.raw`(\{[^{}]*(?<![\w$])port2${port === "port2" ? "" : String.raw`\s*:\s*${name}`}\s*(?=[,}])[^{}]*\}\s*=\s*)new MessageChannel(?:\(\s*\))?`,
    "g",
  );
};

/** What only a module that carries `@vscode/proxy-agent`'s agent says. */
const VSCODE_PROXY = "originalAgent";

/**
 * Where VS Code's proxy agent makes the agent of a request with `agent: false`
 * by the default agent's `constructor`, as compiled or minified: the one member
 * an agent has to make another by.
 */
const VSCODE_PROXY_AGENT =
  /(?<before>(?<![\w$])(?<agent>[\w$]+)\s*=\s*(?<secure>[\w$]+)\s*\?\s*(?<https>[\w$.]+)\.globalAgent\s*:\s*(?<http>[\w$.]+)\.globalAgent\s*[;,]\s*[\w$]+\s*=\s*(?:[\w$]+\s*===\s*(?:false|!1)|!1\s*===\s*[\w$]+)\s*\?\s*new\s+)\k<agent>\.[\w$]+/g;

/**
 * `source` with VS Code's proxy agent making that agent by its class, which
 * the sandbox lets no instance's `constructor` make.
 */
const makingAgentsByClass = (source: string) =>
  source.replaceAll(
    VSCODE_PROXY_AGENT,
    "$<before>($<secure>?$<https>:$<http>).Agent",
  );

/** What only a module that carries VS Code's webview files' handler says. */
const VSCODE_WEBVIEW = "/service-worker.js";

/**
 * Where VS Code answers a page's request for one of its webviews' files, as
 * compiled or minified, with the whole buffer the file's bytes are a view of.
 */
const VSCODE_WEBVIEW_RESPONSE =
  /(?<before>(?<![\w$.])new\s+Response\(\s*[\w$]+\.value\.buffer)\.buffer(?=\s*,\s*\{\s*["']?headers["']?\s*:)/g;

/**
 * `source` with VS Code answering with the file's own bytes. Node 26 shares one
 * 64 KiB buffer between the small ones, so the page got what else was in it,
 * and VS Code's service worker didn't parse. Later versions do this themselves.
 */
const servingFilesAlone = (source: string) =>
  source.replaceAll(VSCODE_WEBVIEW_RESPONSE, "$<before>");

/**
 * `source` with what an app's module can't do on this host rewritten, or
 * undefined for the many with nothing to rewrite, searched as bytes.
 */
const adapted = (source: Buffer) => {
  const rewrites = [
    ...(source.includes(REMOTE) ? [readingLockdown] : []),
    ...(source.includes(VSCODE_ESM) ? [answeringVscodeAtOnce] : []),
    ...(source.includes(VSCODE_PROXY) ? [makingAgentsByClass] : []),
    ...(source.includes(VSCODE_WEBVIEW) ? [servingFilesAlone] : []),
  ];
  return rewrites.length === 0
    ? undefined
    : rewrites.reduce((text, rewrite) => rewrite(text), source.toString());
};

/** A loaded module's source as bytes, copied only when it is text. */
const bytesOf = (source: string | ArrayBuffer | NodeJS.TypedArray) => {
  if (typeof source === "string") {
    return Buffer.from(source);
  } else {
    return ArrayBuffer.isView(source)
      ? Buffer.from(source.buffer, source.byteOffset, source.byteLength)
      : Buffer.from(source);
  }
};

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

/**
 * Loads a CommonJS file as the process's main module, as Electron loads an
 * app's: `require.main` and `process.mainModule` are the module, which an app
 * checks to know it was started and finds its own folder by.
 */
const COMMONJS_MAIN =
  '(path) => { process.getBuiltinModule("node:module")._load(path, null, true); }';

/** A served module's URL, by its format and name. */
const SERVED_URL = /^domicile-electron:(commonjs|module)\/(.+)$/;

/** The URL a served module loads from, as `require` or `import` asks for it. */
const servedUrl = (format: "commonjs" | "module", name: string) =>
  `domicile-electron:${format}/${encodeURIComponent(name)}`;

/** Node's modules the app gets with a member of Electron's, by their names. */
const BUILTINS = new Map([
  ["buffer", { member: "SlowBuffer", source: BUFFER }],
  ["child_process", { member: "fork", source: CHILD_PROCESS }],
]);

/** Which of BUILTINS `name` is, with `node:` or without. */
const builtinOf = (name: string) => {
  const module = name.replace(/^node:/, "");
  const built = BUILTINS.get(module);
  return built && { ...built, module, url: servedUrl("commonjs", module) };
};

/**
 * One of BUILTINS as `import` gets it: its `require`d module, so both get one
 * `member`, with Node's own names, each its member (its import of `node:` goes
 * to Node: see the resolve hook).
 */
const builtinEsm = ({
  member,
  module,
  url,
}: NonNullable<ReturnType<typeof builtinOf>>) =>
  [
    `import served from ${JSON.stringify(url)};`,
    `export * from ${JSON.stringify(`node:${module}`)};`,
    "export default served;",
    `export const ${member} = served.${member};`,
  ].join("\n");

/**
 * Answers the app's `require` and `import` of each of `modules`' names with
 * its object, and of BUILTINS with theirs, as Electron's own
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
  runInThisContext(APP_REALM);
  registerHooks({
    load: (url, context, next) => {
      const match = SERVED_URL.exec(url);
      const name = decodeURIComponent(match?.[2] ?? "");
      // Only what the resolve hook below sent here: any other URL is Node's.
      const builtin = builtinOf(name);
      if (match === null || !(served.has(name) || builtin !== undefined)) {
        const loaded = next(url, context);
        const source =
          loaded.format === "json"
            ? undefined
            : adapted(bytesOf(loaded.source ?? ""));
        return source === undefined ? loaded : { ...loaded, source };
      }
      const format = match[1];
      if (builtin !== undefined && url === builtin.url) {
        return {
          format: "commonjs",
          shortCircuit: true,
          source: builtin.source,
        };
      } else if (builtin !== undefined) {
        return format === "commonjs"
          ? {
              format: "commonjs",
              shortCircuit: true,
              // One module, whichever name asks: one member.
              source: `module.exports = require(${JSON.stringify(builtin.url)});`,
            }
          : {
              format: "module",
              shortCircuit: true,
              source: builtinEsm(builtin),
            };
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
        // A served module's own: one made here, or Node's own.
        return SERVED_URL.test(specifier)
          ? { shortCircuit: true, url: specifier }
          : next(specifier, context);
      } else if (alias !== undefined) {
        return next(alias, context);
      } else if (served.has(specifier) || builtinOf(specifier) !== undefined) {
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

/** Runs the app's CommonJS main, the file `path`. */
export const runCommonJsMain = (path: string): void => {
  runInThisContext(COMMONJS_MAIN)(path);
};

/**
 * Adds Electron's main-process members (electron/process.ts: type,
 * resourcesPath and the like) to the app's `process`, as Electron's has them.
 */
export const addMainProcessMembers = (resourcesPath: string): void => {
  Object.assign(process, electronProcess(resourcesPath));
};

/**
 * Adds Electron's members to a utility process's `process`, with its
 * `parentPort`, as Electron's own utility processes have them.
 */
export const addUtilityProcessMembers = (
  resourcesPath: string,
  parentPort: EventEmitter,
): void => {
  addMainProcessMembers(resourcesPath);
  Object.assign(process, { parentPort, type: "utility" });
};

/** Keeps the app's `process` running past an error it leaves uncaught. */
export const keepProcessRunning = (report: (text: string) => void): void => {
  keepRunningOnUncaughtErrors(process, report);
};
