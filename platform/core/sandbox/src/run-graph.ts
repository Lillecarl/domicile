// Runs a Bun process's entry from its compiled graph, each package in its own
// SES compartment. A preload calls it before Bun loads the entry, and Bun's
// own load of the entry is left empty. See
// docs/architecture/RUNTIME-SANDBOX.md.

import "ses";
import type { Stats } from "node:fs";
import {
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  realpathSync,
  writeSync,
} from "node:fs";
import { builtinModules, createRequire, isBuiltin } from "node:module";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  normalize,
  relative,
  sep,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  attributeBinds,
  bindAsTheBinder,
  binder,
  framesOnStack,
  isBoundFrame,
  keepsCallers,
  markFrameless,
} from "./bound.ts";
import { HARMLESS_BUILTINS } from "./builtin-modules.ts";
import { DATA_EXTENSIONS, parseData } from "./data.ts";
import type { Check, FileModules, Host, HttpAgents } from "./endowments.ts";
import {
  Endowments,
  fileModules,
  GLOBAL_OBJECT_NAMES,
  GLOBALS_ALSO_MODULES,
  globalsAsTheyAre,
  guardSubscriptions,
  sealClasses,
  sealConstructors,
  startOnce,
} from "./endowments.ts";
import type { Allows, Use } from "./grants.ts";
import { allowsOf } from "./grants.ts";
import type { CompiledModule, Graph, GraphModule } from "./graph.ts";
import { graphFileOf, graphSchema } from "./graph.ts";
import {
  captureHostGlobals,
  clockGlobals,
  compileWebAssemblyFromBytes,
  ON_BUN,
  quietly,
} from "./host-globals.ts";
import {
  addFrozen,
  clonesArguments,
  isNative,
  Membrane,
  sourceOf,
} from "./membrane.ts";
import type { Report, Reporter } from "./report.ts";
import { makeReporter } from "./report.ts";

/**
 * Runs `entry` sandboxed if `graphs`, compiled under `tree`, has its graph,
 * and leaves Bun to load it as it is otherwise: processes the sandbox doesn't
 * cover, such as an Electron app's own Bun children or `bun -e`, inherit the
 * preload.
 */
export const runSandboxed = (
  graphs: string,
  tree: string,
  entry: string | undefined,
) => {
  // Bun resolves to real paths, which are under the root's real path.
  const root = realpathSync(tree);
  const entryFile =
    entry !== undefined && existsSync(entry) ? realpathSync(entry) : undefined;
  const graph =
    entryFile === undefined ? undefined : entryGraph(graphs, root, entryFile);
  // A worker thread starts with its process's arguments, the loader among
  // them on Node: it runs outside the sandbox, as making one is `eval`.
  const mainThread = (
    nativeRequire("node:worker_threads") as { isMainThread: boolean }
  ).isMainThread;
  if (mainThread && entryFile !== undefined && graph !== undefined) {
    if (!keepsCallers()) {
      throw new Error(
        "the sandbox can't tell who makes a use: tail calls drop their callers' frames; run Bun with BUN_JSC_useTailCalls=0, as the wrappers do",
      );
    }
    leaveToTheSandbox(entryFile, root);
    compileWebAssemblyFromBytes();
    // Node 26 warns as its `localStorage` is read without a file.
    const hostGlobals = quietly(captureHostGlobals);
    sealConstructors(hostGlobals);
    const agents = captureAgents();
    startOnce(
      (
        nativeRequire("child_process") as {
          ChildProcess: { prototype: object };
        }
      ).ChildProcess,
      clonesArguments,
    );
    cloneArguments();
    // Before the rest: a class is sealed once.
    sealClasses(
      Object.values(agents).map(({ Agent }) => Agent),
      calledByHttpClient,
    );
    sealBuiltinClasses();
    // Checked, once the sandbox is made, for the compartment subscribing.
    let onSubscribe: ((name: string) => void) | undefined;
    guardSubscriptions(
      nativeRequire("diagnostics_channel") as {
        channel: (name: string) => object;
      },
      (name) => {
        onSubscribe?.(name);
      },
    );
    // A channel's class, checked where a compartment names it, reached
    // through a channel too (`new channel.constructor(name)`).
    sealClasses([
      (nativeRequire("diagnostics_channel") as { Channel: unknown }).Channel,
    ]);
    // biome-ignore lint/style/noProcessEnv: read once, before any package runs, so a PATH one sets can't swap the programs another starts
    const hostPath = process.env.PATH;
    // Refuses unless whoever started the process asked only for reports (a
    // test, or someone finding what a policy lacks). Read once, before any
    // package runs; a package can hand it to a program only with `programs
    // {}` (see `LOADER_VARIABLE`).
    // biome-ignore lint/style/noProcessEnv: read once, before any package runs, so none can turn refusing off
    // biome-ignore lint/suspicious/noUndeclaredEnvVars: no task's input: tests set it to only report
    const refuses = process.env.DOMICILE_SANDBOX_REPORT_ONLY !== "1";
    const report = makeReporter(
      // biome-ignore lint/style/noProcessEnv: read once, before lockdown, for tests and CI
      // biome-ignore lint/suspicious/noUndeclaredEnvVars: no task's input: tests and CI set it to collect reports
      process.env.DOMICILE_SANDBOX_REPORT,
      writesAll(ownStderr()),
      refuses,
    );
    showSourceAsWritten();
    // Checked, once the sandbox is made, for the compartment setting it.
    let onPoolSize: (() => void) | undefined;
    keepPoolSizeAssignable(() => {
      onPoolSize?.();
    });
    keepEvaluationNamed();
    bindAsTheBinder();
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
    lockdown(LOCKDOWN_OPTIONS);
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
    markFrameless(new Compartment().globalThis, isNative, sourceOf);
    const globals = { ...hostGlobals, ...clockGlobals() };
    const asItIs = asItIsWithin(globals);
    hardenFormatting();
    const sandbox = new Sandbox(
      graph,
      root,
      {
        agents,
        // biome-ignore lint/style/noProcessEnv: the real environment, which the endowments check each compartment's uses of
        env: process.env,
        globals,
        path: hostPath,
        processRemovers: listenerRemovers(hostGlobals.process),
        refuses,
      },
      entryFile,
      report,
      asItIs,
    );
    attributeBinds(() => sandbox.placeOnStack(), isNative);
    onSubscribe = (name) => {
      sandbox.checkOnStack({ kind: "eval", name });
    };
    onPoolSize = () => {
      sandbox.checkOnStack({ kind: "patchesShared", name: "Buffer.poolSize" });
    };
    sandbox.importEntry(entryFile).catch((error: unknown) => {
      // biome-ignore lint/suspicious/noConsole: the process's last words, as Bun's own for an entry that throws
      console.error(error);
      process.exit(1);
    });
  }
};

/** The error a use refused throws, where the code making it is. */
const refusal = (report: Report) =>
  new Error(
    `domicile-sandbox: refused: ${report.who} uses ${report.kind} ${report.name}, which its policy doesn't grant`,
  );

/**
 * The graph of `entryFile` from `graphs`, or `undefined` when it has none: a
 * file outside `root` has none, whatever is where its graph would be. Throws
 * when `graphs` is missing, so an install that lost its graphs fails rather
 * than run every process unsandboxed.
 */
const entryGraph = (
  graphs: string,
  root: string,
  entryFile: string,
): Graph | undefined => {
  if (!existsSync(graphs)) {
    throw new Error(
      `the sandbox has no graphs at ${graphs}: this install is incomplete`,
    );
  }
  const entry = relative(root, entryFile);
  const file = graphFileOf(graphs, entry);
  if (entry === ".." || entry.startsWith(`..${sep}`) || !existsSync(file)) {
    return undefined;
  }
  return graphSchema.parse(JSON.parse(readFileSync(file, "utf8")));
};

/**
 * The host's functions that structured-clone their first argument, before
 * any package could replace them (a child's `send`: `startOnce`): a
 * compartment's object reaches them as a stand-in, a proxy, which a clone
 * refuses (see `clonesArguments`).
 */
const cloneArguments = () => {
  const threads = nativeRequire("worker_threads") as {
    Worker: { prototype: { postMessage: unknown } };
  };
  const { serialize } = nativeRequire("v8") as { serialize: unknown };
  for (const fn of [
    structuredClone,
    threads.Worker.prototype.postMessage,
    MessagePort.prototype.postMessage,
    BroadcastChannel.prototype.postMessage,
    serialize,
    // A forked child's own, to its parent.
    process.send,
  ]) {
    if (fn !== undefined) {
      clonesArguments(fn);
    }
  }
};

/**
 * Keeps intrinsics as close to Bun's as SES allows: stacks and the console
 * unchanged, `eval` inside a compartment allowed (it reaches only that
 * compartment's globals), assignments that override a frozen prototype's
 * member allowed, and locale methods (`toLocaleString`, `localeCompare`) and
 * `RegExp.prototype.compile` as they are. An uncaught exception is left to the
 * process's own listeners, as in plain Bun: SES's own listener would exit even
 * where the app keeps running, as an Electron app's main process does
 * (VSCodium's logs the error and goes on). SES still reports a rejection
 * nothing handles, and the process runs on past it, as before.
 */
const LOCKDOWN_OPTIONS = {
  consoleTaming: "unsafe",
  errorTaming: "unsafe",
  errorTrapping: "none",
  evalTaming: "unsafe-eval",
  localeTaming: "unsafe",
  overrideTaming: "severe",
  regExpTaming: "unsafe",
  reporting: "none",
  stackFiltering: "verbose",
} as const;

/**
 * Stderr as the sandbox's own descriptor, opened before any package runs:
 * a package that closes descriptor 2 (or opens another file on it) can't
 * take the reports with it. A new open of a pipe or terminal blocks, so a
 * full pipe waits rather than failing. Descriptor 2 itself where `/proc` can't
 * open it (a socket, or no `/proc`).
 */
const ownStderr = (): number => {
  try {
    return openSync("/proc/self/fd/2", "a");
  } catch {
    return 2;
  }
};

/** How long a report waits for a full stderr before it goes to the file only. */
const STDERR_PATIENCE_MS = 1000;

/**
 * Writes all of `text` to `fd`, waiting out a full pipe for a while, and only
 * while `fd` is still the file it was: a package that closes it and opens
 * another file gets nothing written there. What it calls is taken when it
 * is made, before any package runs.
 */
const writesAll = (fd: number) => {
  // A millisecond's wait, which no package can replace (Atomics is frozen).
  const cell = new Int32Array(new SharedArrayBuffer(4));
  const sleep = () => Atomics.wait(cell, 0, 0, 1);
  const identity = (stats: Stats) => `${stats.dev}:${stats.ino}`;
  const was = identity(fstatSync(fd));
  const encoder = new TextEncoder();
  const { encode } = encoder;
  const now = Date.now;
  return (text: string): void => {
    if (identity(fstatSync(fd)) !== was) {
      throw new Error("sandbox: stderr is another file now");
    }
    const bytes = Reflect.apply(encode, encoder, [text]) as Uint8Array;
    const until = now() + STDERR_PATIENCE_MS;
    let written = 0;
    while (written < bytes.length) {
      try {
        written += writeSync(fd, bytes, written);
      } catch (error) {
        if ((error as { code?: unknown }).code !== "EAGAIN" || now() > until) {
          throw error;
        }
        sleep();
      }
    }
  };
};

/**
 * What the membrane passes as it is, since nothing in it changes: the
 * language's intrinsics, as lockdown froze them, and `Buffer`, hardened here
 * (its prototype is every buffer's, which the host and each compartment
 * share as they are, as bytes).
 */
const asItIsWithin = (hostGlobals: Record<string, unknown>) => {
  // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
  harden(hostGlobals.Buffer);
  // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
  const languageGlobals = new Compartment().globalThis;
  const found = new WeakSet<object>();
  addFrozen(found, [
    ...Reflect.ownKeys(languageGlobals).map(
      (key) => Reflect.getOwnPropertyDescriptor(languageGlobals, key)?.value,
    ),
    hostGlobals.Date,
    hostGlobals.Math,
    hostGlobals.Buffer,
  ]);
  return found;
};

/**
 * The host's `util.inspect`, and the `stylize` functions it gives a custom
 * inspector, hardened: what formats a compartment's object (see
 * `formatsAndWrites`) hands the object's own inspector
 * (`[util.inspect.custom]`) them as they are, which every compartment
 * shares.
 */
const hardenFormatting = () => {
  const { inspect } = nativeRequire("util") as {
    inspect: ((...args: unknown[]) => unknown) & {
      custom: symbol;
      defaultOptions: object;
      replDefaults?: object;
    };
  };
  // Each formatter's own, util.inspect's and Bun's (the console's), which
  // each hands every compartment's custom inspector.
  const formats = [
    (value: unknown, options: object) => inspect(value, options),
    ...(ON_BUN
      ? [(value: unknown, options: object) => Bun.inspect(value, options)]
      : []),
  ];
  const stylizers = formats.flatMap((format) =>
    [false, true].map((colors) => {
      let stylize: unknown;
      format(
        {
          [inspect.custom]: (
            _depth: unknown,
            options: { stylize: unknown },
          ) => {
            stylize = options.stylize;
            return "";
          },
        },
        { colors },
      );
      return stylize;
    }),
  );
  // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
  harden([inspect, inspect.defaultOptions, inspect.replDefaults, ...stylizers]);
};

/**
 * Tells the membrane which host functions only read what they're given
 * (what formats a value: the console's, `util.inspect`),
 * which get a compartment's objects as they are, to show them as they are,
 * which run on what a compartment gives them as it holds it, so their
 * writes reach the checks (`util.inherits`, `util._extend`), and which
 * write to one of their arguments.
 */
const formatsAndWrites = (
  membrane: Membrane,
  globals: Record<string, unknown>,
) => {
  const util = nativeRequire("util") as Record<string, unknown>;
  // `Bun.inspect`, as a compartment's `Bun` gives it, tells it itself.
  const { console: hostConsole } = globals;
  // Each with where its options are, if it takes any.
  for (const [fn, options] of [
    [util.inspect, 1],
    [util.format, undefined],
    [util.formatWithOptions, 0],
    ...(isObjectLike(hostConsole)
      ? Object.entries(hostConsole)
          .filter(([name]) => name !== "Console")
          .map(([name, value]) => [value, name === "dir" ? 1 : undefined])
      : []),
  ] as [unknown, number | undefined][]) {
    if (typeof fn === "function") {
      membrane.reads(fn, options);
    }
  }
  membrane.asLanguage(util.inherits);
  membrane.asLanguage(util._extend);
  // What every emitter and stream starts with.
  const events = nativeRequire("events") as Record<string, unknown>;
  // With no emitter named, it sets the default.
  membrane.writes(
    events.setMaxListeners,
    (args) => (args.length <= 1 ? events : undefined),
    "[events.setMaxListeners]",
  );
  const stream = nativeRequire("stream") as Record<string, unknown>;
  membrane.writes(
    stream.setDefaultHighWaterMark,
    () => stream,
    "[stream.setDefaultHighWaterMark]",
  );
};

/**
 * Makes a function's source text read as Bun gives it, with `import.meta` and
 * `import(` where a compiled module has SES's stand-ins for them: code such as
 * Vite's copies a function's text into a bundle or a worker, where the
 * stand-ins name nothing. Runs before lockdown freezes `Function.prototype`.
 */
const showSourceAsWritten = () => {
  const original = Function.prototype.toString;
  Object.defineProperty(Function.prototype, "toString", {
    configurable: true,
    // A method, so it has the name and no prototype, as the original.
    value: {
      toString(this: unknown) {
        return Reflect.apply(original, this, [])
          .replaceAll(`${HIDDEN}___meta`, "import.meta")
          .replaceAll(`${HIDDEN}import(`, "import(");
      },
    }.toString,
    writable: true,
  });
};

/**
 * Keeps `Buffer.poolSize` assignable once lockdown freezes `Buffer`, which SES
 * hardens as a host intrinsic: VSCodium's main sets it. Bun allocates without
 * a pool; its one reader, a streams helper, uses it only as a copy threshold.
 * Kept as a number, so the gate can tell the getter returns data. Setting
 * it is checked (`onSet`), as `patchesShared`. Runs before lockdown.
 */
const keepPoolSizeAssignable = (onSet: () => void) => {
  let poolSize = Number(Buffer.poolSize);
  Object.defineProperty(Buffer, "poolSize", {
    configurable: true,
    enumerable: true,
    get: () => +poolSize,
    set: (value: unknown) => {
      // Shared by every compartment: changing it is `patchesShared`, as any shared
      // host object's member is.
      onSet();
      poolSize = Number(value);
    },
  });
};

/**
 * Refuses `evaluate`'s `__moduleShimLexicals__`, with which SES runs none of
 * the compartment's transforms: code a compartment evaluates is named by
 * them. Runs before lockdown.
 */
const keepEvaluationNamed = () => {
  // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
  const evaluate = Compartment.prototype.evaluate;
  // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
  Object.defineProperty(Compartment.prototype, "evaluate", {
    configurable: true,
    // A method, as the original.
    value: {
      evaluate(this: Compartment, source: unknown, options: object = {}) {
        // Read once, so a getter can't answer SES otherwise.
        const { __moduleShimLexicals__: lexicals, ...rest } = options as {
          __moduleShimLexicals__?: unknown;
        };
        if (lexicals === undefined) {
          return Reflect.apply(evaluate, this, [source, rest]);
        } else {
          throw new TypeError(
            "sandbox: evaluate's __moduleShimLexicals__ would skip naming the code",
          );
        }
      },
    }.evaluate,
    writable: true,
  });
};

/** What `@endo/module-source` starts the names it adds to a module with. */
const HIDDEN = "$h\u034f_";

/** Leaves the runtime's own load of the entry empty, since the sandbox runs it. */
/**
 * The files run outside the graph: each a compartment loaded as `loadsCode`
 * (an Electron app's main) and, on Node (the Electron host's), each such a
 * file loads natively in turn. Each holds whole authority, as the file that
 * loaded it.
 */
const outsideFiles = new Set<string>();

/**
 * The packages those files start in, by directory: an app may load its own
 * files past the runtime's resolver (`new Module(file)`, as Claude's does),
 * so any file of one's holds the authority its first did.
 */
const outsidePackages = new Set<string>();

/**
 * Adds `file`, which starts code outside the graph, and the package it is in:
 * the closest directory above it with a `package.json`. None that holds
 * `root` or is in it, whose files the graph answers for.
 */
const startsOutside = (file: string, root: string) => {
  outsideFiles.add(file);
  const home = isAbsolute(file) ? packageAbove(dirname(file)) : undefined;
  if (home !== undefined && !isWithin(home, root) && !isWithin(root, home)) {
    outsidePackages.add(home);
  }
};

const packageAbove = (directory: string): string | undefined => {
  if (existsSync(join(directory, "package.json"))) {
    return directory;
  } else {
    const parent = dirname(directory);
    return parent === directory ? undefined : packageAbove(parent);
  }
};

/** Whether `path` is `directory` or in it. */
const isWithin = (path: string, directory: string) =>
  path === directory ||
  path.startsWith(directory.endsWith(sep) ? directory : `${directory}${sep}`);

const isOutside = (file: string) =>
  outsideFiles.has(file) ||
  (isAbsolute(file) &&
    [...outsidePackages].some((home) => isWithin(normalize(file), home)));

/**
 * Adds `file` to `outsideFiles` when `parent`, which loads it natively, is
 * one, or it has none: only code outside every compartment loads a file as a
 * process's main module (the Electron host's `runCommonJsMain`), but for
 * `entryFile`, which Node does and the sandbox runs.
 */
const loadedNatively = (
  parent: string | undefined,
  file: string,
  entryFile: string,
  root: string,
) => {
  if (isAbsolute(file)) {
    if (parent === undefined && file !== entryFile) {
      startsOutside(file, root);
    } else if (parent !== undefined && isOutside(parent)) {
      outsideFiles.add(file);
    }
  }
};

/** A `file:` URL's path, or `undefined` for any other. */
const pathOf = (url: string | undefined) =>
  url?.startsWith("file:") ? fileURLToPath(url) : undefined;

const leaveToTheSandbox = (entryFile: string, root: string) => {
  if (!ON_BUN) {
    const entryUrl = pathToFileURL(entryFile).href;
    (
      nativeRequire("node:module") as {
        registerHooks: (hooks: {
          load: (
            url: string,
            context: object,
            next: (url: string, context: object) => unknown,
          ) => unknown;
          resolve: (
            specifier: string,
            context: { parentURL?: string },
            next: (specifier: string, context: object) => { url: string },
          ) => unknown;
        }) => unknown;
      }
    ).registerHooks({
      load: (url, context, next) =>
        url === entryUrl
          ? { format: "module", shortCircuit: true, source: "" }
          : next(url, context),
      resolve: (specifier, context, next) => {
        const resolved = next(specifier, context);
        const file = pathOf(resolved.url);
        if (file !== undefined) {
          loadedNatively(
            context.parentURL === undefined
              ? undefined
              : (pathOf(context.parentURL) ?? context.parentURL),
            file,
            entryFile,
            root,
          );
        }
        return resolved;
      },
    });
    return;
  }
  const filter = new RegExp(`^${RegExp.escape(entryFile)}$`);
  Bun.plugin({
    name: "domicile-sandbox",
    setup: (build) => {
      build.onLoad({ filter }, () => ({ contents: "", loader: "js" }));
    },
  });
};

/**
 * Node's require, for what a compartment loads natively and the built-in
 * modules sealed before any package runs.
 */
const nativeRequire = createRequire(import.meta.url);

/** `real`'s own `off` and `removeListener` (`process`'s), as they are before any package runs. */
const listenerRemovers = (real: unknown): ReadonlySet<unknown> => {
  const { off, removeListener } = real as {
    off: unknown;
    removeListener: unknown;
  };
  return new Set([off, removeListener]);
};

/**
 * `http`'s and `https`'s agents, before any package runs and before their
 * classes are sealed.
 */
const captureAgents = (): Record<string, HttpAgents> =>
  Object.fromEntries(
    ["http", "https"].map((name) => [
      `${name}:`,
      {
        Agent: (nativeRequire(name) as HttpAgents).Agent,
        globalAgent: (nativeRequire(name) as HttpAgents).globalAgent,
      },
    ]),
  );

/** Node's HTTP client, as a stack names it: Bun's file, then Node's. */
const HTTP_CLIENT: ReadonlySet<string> = new Set([
  "node:_http_client",
  "node:internal/http/client",
]);

/**
 * Whether Node's HTTP client itself calls the sandbox's function running now,
 * as it makes a request's own agent (`agent: false`) by the default one's
 * `constructor`. Never code it was handed to, which may act for a package.
 */
const calledByHttpClient = (): boolean => {
  for (const frame of framesOnStack(STACK_DEPTH)) {
    // Runs as who bound it, whoever calls it.
    if (isBoundFrame(frame)) {
      return false;
    }
    if (dirname(frame.file) !== OWN_DIRECTORY) {
      return HTTP_CLIENT.has(frame.file);
    }
  }
  return false;
};

/**
 * Seals the classes of each built-in module a policy names (`vm.Script`,
 * `child_process.ChildProcess`, `net.Socket`), before any package runs, so an
 * instance or a prototype can't lead back to one unchecked.
 */
const sealBuiltinClasses = () => {
  // Node warns as an experimental one (`wasi`) loads.
  quietly(() => sealEachBuiltin(new Set(HARMLESS_BUILTINS)));
};

/** Seals the classes of each built-in module that isn't `harmless`. */
const sealEachBuiltin = (harmless: ReadonlySet<string>) => {
  for (const name of builtinModules) {
    // The `_` ones (`_tls_wrap`) are deprecated, and export the classes of
    // the modules they belong to (`tls`), sealed there.
    // Node's `domain`, and `repl`, which loads it, can't load under
    // lockdown (it patches promises), nor before it: lockdown refuses once
    // domains are on. No package reaches them.
    const bare = name.replace(/^node:/u, "");
    if (
      !(
        harmless.has(bare) ||
        name.startsWith("_") ||
        (!ON_BUN && (bare === "domain" || bare === "repl"))
      )
    ) {
      let exported: unknown;
      try {
        exported = nativeRequire(name);
      } catch {
        // One this Bun can't load, which no package can either.
        continue;
      }
      if (isObjectLike(exported)) {
        sealClasses(Object.values(exported));
      }
    }
  }
};

/** A module's place in the sandbox: its file, or a built-in's name. */
type Specifier = string;

/** A compartment, with its checks of what its code uses. */
type Place = {
  readonly allows: Allows;
  /** Whether a dependency's code runs in it, not one of the tree's own files. */
  readonly dependency: boolean;
  readonly check: Check;
  readonly compartment: Compartment;
  readonly endowments: Endowments;
};

/**
 * The compartments of one graph: one per dependency, and one per file of the
 * tree's own packages, whose policies grant each file its own uses.
 */
class Sandbox {
  /** The file the process runs, the one module whose `import.meta.main` is true. */
  readonly #entryFile: Specifier;
  readonly #places = new Map<string, Place>();
  readonly #placeOfCompartment = new WeakMap<Compartment, Place>();
  /** Each ES module's descriptor, made once, by its file: see #ownDescriptor. */
  readonly #madeModules = new Map<Specifier, ModuleDescriptor>();
  readonly #report: Reporter;
  /** Each CommonJS module's `module`, whose `exports` a `require` reads when it runs. */
  readonly #commonJsModules = new Map<Specifier, { exports: unknown }>();
  readonly #requiredModules = new Map<Specifier, object>();
  readonly #graph: Graph;
  readonly #host: Omit<
    Host,
    | "asItIs"
    | "builtin"
    | "files"
    | "fromEngine"
    | "reads"
    | "rejected"
    | "shared"
  >;
  readonly #root: string;
  readonly #membrane: Membrane;
  /** `fs` and `fs/promises` as compartments without `native` get them. */
  readonly #files: FileModules;
  /** Each module's file, by the name its code's frames give it. */
  readonly #sourceFiles = new Map<string, Specifier>();
  /** The code the sandbox itself has a compartment evaluate now, named already. */
  #evaluating: string | undefined;

  constructor(
    graph: Graph,
    root: string,
    host: Omit<
      Host,
      | "asItIs"
      | "builtin"
      | "files"
      | "fromEngine"
      | "reads"
      | "rejected"
      | "shared"
    >,
    entryFile: Specifier,
    report: Reporter,
    asItIs: WeakSet<object>,
  ) {
    this.#membrane = new Membrane(asItIs, (name) => {
      this.checkOnStack({ kind: "patchesShared", name });
    });
    formatsAndWrites(this.#membrane, host.globals);
    const files = {
      fs: nativeRequire("node:fs") as object,
      promises: nativeRequire("node:fs/promises") as object,
    };
    // A file outside the graph loads the real `fs`: one that calls this one
    // got it of a package, so its own authority is no answer to the check.
    this.#files = fileModules(files, (use) => {
      this.checkOnStack(use, { trustsOutside: false });
    });
    // However a compartment reaches the real modules: a stream holds `fs`.
    this.#membrane.replace(files.fs, this.#files.fs);
    this.#membrane.replace(files.promises, this.#files.promises);
    // Named as the globals they are, whichever module reaches one first.
    for (const [name, value] of globalsAsTheyAre(host.globals)) {
      this.#membrane.shared(value, name);
    }
    this.#host = host;
    this.#entryFile = entryFile;
    this.#report = report;
    this.#graph = graph;
    this.#root = root;
  }

  /**
   * Checks `use` for the compartment whose code makes it: the innermost of
   * the graph's modules on the stack. For uses the host's own objects make
   * for whoever calls them: a write to a shared host object, which runs code
   * in every compartment that calls it, or a diagnostics channel subscribed
   * to. A use a file outside the graph makes itself is let through, unless
   * `trustsOutside` is false: what only a package can have handed it.
   */
  checkOnStack(use: Use, { trustsOutside } = { trustsOutside: true }) {
    const place = this.placeOnStack();
    if (place !== undefined) {
      place.check(use);
    } else if (!trustsOutside || !this.#outsideOnStack()) {
      const who = "a file outside the graph";
      this.#report({ ...use, who });
      if (this.#host.refuses) {
        throw refusal({ ...use, who });
      }
    }
  }

  /**
   * Whether a file the sandbox ran outside the graph makes the use itself:
   * the innermost frame past the sandbox's own. Its loading was checked as
   * `loadsCode`, so it holds whole authority, as VSCodium's main, setting
   * `Buffer.poolSize` once it has awaited, does; so does any function of its
   * that a package calls. Not when native code is innermost: a compartment's
   * function handed to it can run there (`JSON.stringify` calling a `toJSON`).
   */
  #outsideOnStack(): boolean {
    for (const frame of framesOnStack(Number.POSITIVE_INFINITY)) {
      // The runtime's own modules (`node:diagnostics_channel`'s `subscribe`)
      // act for their caller, as the sandbox's do.
      if (
        dirname(frame.file) !== OWN_DIRECTORY &&
        !frame.file.startsWith("node:")
      ) {
        return isOutside(frame.file);
      }
    }
    return false;
  }

  /**
   * The compartment whose code runs now: the innermost of the graph's
   * modules on the stack, or who bound the innermost function bound to
   * native code (see `bound.ts`), whichever is innermost.
   */
  placeOnStack(): Place | undefined {
    // Deep enough to reach past the membrane's and the checks' own frames;
    // the whole stack when a chain of native frames (a proxy's traps on
    // `Reflect.set`) pushes the compartment's past that.
    const frames = framesOnStack(STACK_DEPTH);
    return (
      this.#placeIn(frames) ??
      (frames.length < STACK_DEPTH
        ? undefined
        : this.#placeIn(framesOnStack(Number.POSITIVE_INFINITY)))
    );
  }

  #placeIn(frames: ReturnType<typeof framesOnStack>): Place | undefined {
    for (const frame of frames) {
      // Past it, only callers awaiting what runs: none of them runs it.
      if (frame.awaits) {
        return undefined;
      }
      if (isBoundFrame(frame)) {
        return binder() as Place | undefined;
      }
      const file = this.#sourceFiles.get(frame.file) ?? frame.file;
      if (this.#moduleOf(file) !== undefined) {
        return this.#placeOf(this.#compartmentOf(file));
      }
    }
    return undefined;
  }

  importEntry(entryFile: string) {
    return this.#compartmentOf(entryFile).import(entryFile);
  }

  #moduleOf(file: Specifier): GraphModule | undefined {
    return isAbsolute(file)
      ? this.#graph.modules[relative(this.#root, file)]
      : undefined;
  }

  /**
   * `code`, marked as `file`'s, so a stack names it for its frames: how
   * `placeOnStack` finds the compartment making a use.
   */
  #withSourceUrl(code: string, file: Specifier): string {
    const url = sourceUrlOf(file);
    this.#sourceFiles.set(url, file);
    return `${code}\n//# sourceURL=${url}\n`;
  }

  /**
   * `code`, the graph's program of the module `file`, named as `file`, for
   * the one time the module is made. The caller then drops the graph's copy:
   * SES and the engine keep their own, so it would only double the text (about
   * 3 MiB of an Electron app's main process). A second time throws, so a
   * module never runs as nothing.
   */
  #programOf(file: Specifier, code: string | undefined): string {
    if (code === undefined) {
      throw new Error(
        `sandbox: ${file} was already made once, and its program let go`,
      );
    }
    return this.#withSourceUrl(code, file);
  }

  /** The compartment of the graph's module `file`. */
  #compartmentOf(file: Specifier): Compartment {
    const graphModule = this.#moduleOf(file);
    if (graphModule === undefined) {
      throw new Error("sandbox: a module outside the graph has no compartment");
    } else {
      const graphPackage = this.#graph.packages[graphModule.package];
      if (graphPackage === undefined) {
        throw new Error(`sandbox: ${file} has no package in the graph`);
      }
      // A dependency's files share one compartment, named as its policy
      // grants are; each file of the tree's own has its own.
      const key = graphPackage.dependency
        ? graphModule.package
        : relative(this.#root, file);
      const place =
        this.#places.get(key) ??
        this.#makePlace(
          file,
          graphPackage.dependency,
          key,
          graphPackage.dependency ? graphPackage.name : key,
          allowsOf(
            graphPackage,
            relative(join(this.#root, graphModule.package), file),
          ),
        );
      return place.compartment;
    }
  }

  /**
   * A compartment, by `key`, for code that `who` names in a report. Code it
   * evaluates is named as `file`'s.
   */
  #makePlace(
    file: Specifier,
    dependency: boolean,
    key: string,
    who: string,
    allows: Allows,
  ): Place {
    const report = this.#report;
    const refuses = this.#host.refuses;
    const check: Check = (use, quietly = false) => {
      if (!allows(use)) {
        report({ ...use, who });
        // A variable not granted reads as unset (see `checkedEnv`).
        if (refuses && !quietly) {
          throw refusal({ ...use, who });
        }
      }
    };
    const membrane = this.#membrane;
    const endowments = new Endowments(check, allows, {
      asItIs: (value) => membrane.asItIs(value),
      builtin: (name) => this.#native(compartment, name),
      files: this.#files,
      fromEngine: (value) => membrane.fromEngine(value),
      reads: (fn, options) => {
        membrane.reads(fn, options);
        return fn;
      },
      rejected: (promise) => membrane.rejected(promise),
      shared: (value, name) => membrane.shared(value, name),
      ...this.#host,
    });
    // Appended, as a stack takes the last name code gives itself. The
    // sandbox's own CommonJS modules keep theirs.
    const named: Transform = (source) =>
      source === this.#evaluating ? source : this.#withSourceUrl(source, file);
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
    const compartment: Compartment = new Compartment({
      __options__: true,
      importHook: async (specifier: Specifier) => {
        if (
          this.#moduleOf(specifier) === undefined &&
          (isAbsolute(specifier) ||
            // Node imports a module a `data:` URL holds, but can't require it.
            (!ON_BUN && specifier.startsWith("data:")))
        ) {
          // The runtime's own `import`, for a module the graph doesn't hold,
          // such as one with top-level await: it runs outside every
          // compartment.
          check({ kind: "loadsCode", name: specifier });
          startsOutside(specifier, this.#root);
          return {
            source: esModuleSource(
              membrane.shared(await import(specifier), specifier) as Record<
                string,
                unknown
              >,
            ),
          };
        } else {
          return this.#descriptorFor(compartment, specifier);
        }
      },
      importNowHook: (specifier: Specifier) =>
        this.#descriptorFor(compartment, specifier),
      name: key,
      resolveHook: (specifier: string, referrer: Specifier) =>
        this.#resolve(specifier, referrer, compartment),
      // Run on what `evaluate`, `eval` and `Function` run, not on modules.
      transforms: [named],
    });
    giveGlobalsWhenUsed(compartment, endowments.globalNames(), (name) =>
      membrane.shared(endowments.global(name), name),
    );
    ownGlobalObject(compartment);
    checkEvaluators(compartment, check, named);
    const place = { allows, check, compartment, dependency, endowments };
    this.#places.set(key, place);
    this.#placeOfCompartment.set(compartment, place);
    return place;
  }

  #placeOf(compartment: Compartment): Place {
    const place = this.#placeOfCompartment.get(compartment);
    if (place === undefined) {
      throw new Error("sandbox: a compartment the sandbox didn't make");
    } else {
      return place;
    }
  }

  /**
   * What a module the graph doesn't hold is to `compartment`: a built-in, as
   * its endowments make it, or a file Bun loads outside every compartment,
   * such as an Electron app's main, which runs code no review read.
   */
  #native(compartment: Compartment, specifier: Specifier): unknown {
    const { check, endowments } = this.#placeOf(compartment);
    const extension = extname(specifier);
    if (isAbsolute(specifier) && DATA_EXTENSIONS.has(extension)) {
      // Data, as Bun reads it, such as a native binding's package.json.
      return parseData(extension, readFileSync(specifier, "utf8"));
    } else if (isAbsolute(specifier) || !isBuiltin(specifier)) {
      // A file outside the graph, or code a specifier holds (`data:`,
      // `blob:`): Bun runs it outside every compartment.
      check({ kind: "loadsCode", name: specifier });
      startsOutside(specifier, this.#root);
      return this.#membrane.shared(nativeRequire(specifier), specifier);
    } else {
      return this.#membrane.shared(
        endowments.builtin(
          specifier,
          nativeRequire(specifier),
          // A directory, by its trailing slash, resolves from inside it.
          (from) =>
            this.#membrane.asItIs(
              this.#requireFor(
                compartment,
                from.endsWith("/") ? join(from, "index.js") : from,
              ),
            ),
        ),
        specifier,
      );
    }
  }

  /** Where `specifier`, imported by `referrer`, leads: the graph's answer, or Bun's for a specifier built at run time. */
  #resolve(
    specifier: string,
    referrer: Specifier,
    compartment: Compartment,
    loads = true,
  ): Specifier {
    const graphModule = this.#moduleOf(referrer);
    const resolved = graphModule?.resolved[specifier];
    const builtin = graphModule?.builtins[specifier];
    if (resolved !== undefined) {
      return this.#reached(join(this.#root, resolved), compartment, loads);
    } else if (builtin !== undefined) {
      return builtin;
    } else if (graphModule?.missing.includes(specifier) === true) {
      throw notFound(specifier, referrer);
    } else {
      // This module's own `import.meta`, which no package reaches, rather
      // than `Bun.resolveSync`, a shared member a package could replace. It
      // resolves as `Bun.resolveSync(specifier, dirname(referrer))`.
      const file = ON_BUN
        ? import.meta.resolveSync(specifier, referrer)
        : createRequire(referrer).resolve(specifier);
      // A specifier built at run time never gets a module tree-shaking left
      // out: only the static links it stands in for do.
      if (loads && this.#moduleOf(file)?.compiled.kind === "dropped") {
        throw leftOut(relative(this.#root, file));
      } else {
        return this.#reached(file, compartment, loads);
      }
    }
  }

  /**
   * `file`, which `compartment`'s code loads, from whatever file it names
   * (`createRequire`). A dependency's code that loads one of the tree's own
   * files (`../../../app/helper.ts`) runs it with that file's grants, as no
   * import of the tree's gave it: `eval`. Finding where one is
   * (`require.resolve`), or loading its data (JSON), runs nothing.
   */
  #reached(
    file: Specifier,
    compartment: Compartment,
    loads: boolean,
  ): Specifier {
    const to = this.#moduleOf(file);
    const place = this.#placeOf(compartment);
    if (
      loads &&
      place.dependency &&
      to?.compiled.kind !== "json" &&
      to !== undefined &&
      this.#graph.packages[to.package]?.dependency === false
    ) {
      place.check({ kind: "loadsCode", name: relative(this.#root, file) });
    }
    return file;
  }

  /** How `compartment` gets the module `specifier`. */
  #descriptorFor(
    compartment: Compartment,
    specifier: Specifier,
  ): ModuleDescriptor {
    const graphModule = this.#moduleOf(specifier);
    if (graphModule === undefined) {
      // A built-in, or a module the graph doesn't hold: one an import built
      // at run time names, such as an Electron app's main. Bun loads it.
      return { source: namespaceSource(this.#native(compartment, specifier)) };
    } else {
      const owner = this.#compartmentOf(specifier);
      return owner === compartment
        ? this.#ownDescriptor(compartment, specifier, graphModule.compiled)
        : { compartment: owner, namespace: specifier };
    }
  }

  #ownDescriptor(
    compartment: Compartment,
    file: Specifier,
    compiled: CompiledModule,
  ): ModuleDescriptor {
    switch (compiled.kind) {
      case "esm": {
        // SES asks again for a module whose load is under way in another
        // import (two `import()`s sharing it, an `importNow` meanwhile) or
        // failed: each gets this one, made once, as the file has one owner.
        const made = this.#madeModules.get(file);
        if (made !== undefined) {
          return made;
        }
        const program = this.#programOf(
          file,
          compiled.record.__syncModuleProgram__,
        );
        delete (compiled.record as { __syncModuleProgram__?: string })
          .__syncModuleProgram__;
        const descriptor = {
          importMeta: this.#importMeta(compartment, file),
          source: { ...compiled.record, __syncModuleProgram__: program },
          specifier: file,
        };
        this.#madeModules.set(file, descriptor);
        return descriptor;
      }
      case "cjs":
        return { source: this.#commonJsSource(file, compiled) };
      case "json":
        return { source: dataSource(compiled.value) };
      case "dropped":
        return {
          source: droppedSource(relative(this.#root, file), compiled.exports),
        };
      case "addon":
        // Native code, which no compartment holds.
        this.#placeOf(compartment).check({ kind: "native", name: file });
        return {
          source: namespaceSource(
            this.#membrane.shared(nativeRequire(file), file),
          ),
        };
    }
  }

  /** A CommonJS module as SES runs one: its wrapper called in its compartment, then its `module.exports` read for its named exports. */
  #commonJsSource(
    file: Specifier,
    compiled: Extract<CompiledModule, { kind: "cjs" }>,
  ): VirtualModuleSource {
    return {
      execute: (exports: Record<string, unknown>, compartment: Compartment) => {
        // SES copies a source into any compartment that names it as one
        // (`{ source: file }`), which would run it named as `file`.
        if (compartment === this.#compartmentOf(file)) {
          const module = { exports: {} as unknown, filename: file, id: file };
          this.#commonJsModules.set(file, module);
          const functor = this.#programOf(file, compiled.functor);
          delete (compiled as { functor?: string }).functor;
          const wrapper = this.#evaluate(compartment, functor) as (
            this: unknown,
            ...args: unknown[]
          ) => void;
          wrapper.call(
            module.exports,
            this.#requireFor(compartment, file),
            module.exports,
            module,
            file,
            dirname(file),
            // `import()`, which the functor takes when the module calls it.
            (specifier: string) =>
              compartment
                .import(this.#resolve(specifier, file, compartment))
                .then(({ namespace }) => namespace),
          );
          assignNamespace(exports, compiled.exports, module.exports);
        } else {
          throw new Error(
            "sandbox: a CommonJS module runs only in its own compartment",
          );
        }
      },
      exports: [...new Set([...compiled.exports, "default"])],
      imports: compiled.imports.filter(
        (specifier) => !this.#moduleOf(file)?.missing.includes(specifier),
      ),
      reexports: compiled.reexports,
    };
  }

  /** Has `compartment` evaluate `code`, which names itself. */
  #evaluate(compartment: Compartment, code: string): unknown {
    this.#evaluating = code;
    try {
      return compartment.evaluate(code);
    } finally {
      this.#evaluating = undefined;
    }
  }

  /**
   * What `require` of an ES module gives, as Bun gives it: its namespace,
   * marked `__esModule` so compiled CommonJS reads its default as `default`.
   */
  #requiredModule(file: Specifier, namespace: object): object {
    const existing = this.#requiredModules.get(file);
    if (existing === undefined) {
      // The namespace itself can't take a member: it is frozen.
      const required = Object.freeze(
        Object.defineProperties(
          Object.create(null) as object,
          Object.fromEntries([
            ...namespaceKeys(file, namespace).map((key) => [
              key,
              {
                enumerable: true,
                get: () => Reflect.get(namespace, key),
              },
            ]),
            ["__esModule", { value: true }],
            [Symbol.toStringTag, { value: "Module" }],
          ]),
        ),
      );
      this.#requiredModules.set(file, required);
      return required;
    } else {
      return existing;
    }
  }

  /** `require` for the module `referrer`, through its compartment. */
  #requireFor(compartment: Compartment, referrer: Specifier) {
    const require = (specifier: string): unknown => {
      const resolved = this.#resolve(specifier, referrer, compartment);
      const graphModule = this.#moduleOf(resolved);
      if (graphModule === undefined) {
        return this.#native(compartment, resolved);
      } else if (graphModule.compiled.kind === "addon") {
        this.#placeOf(compartment).check({ kind: "native", name: resolved });
        return nativeRequire(resolved);
      } else if (graphModule.compiled.kind === "dropped") {
        throw leftOut(relative(this.#root, resolved));
      } else {
        const namespace = compartment.importNow(resolved) as {
          readonly default?: unknown;
        };
        switch (graphModule.compiled.kind) {
          case "json":
            return namespace.default;
          case "cjs":
            return this.#commonJsModules.get(resolved)?.exports;
          case "esm":
            return this.#requiredModule(resolved, namespace);
        }
      }
    };
    require.resolve = (specifier: string) =>
      this.#resolve(specifier, referrer, compartment, false);
    return require;
  }

  /** What `import.meta` holds in a module, as Bun gives it. */
  #importMeta(compartment: Compartment, file: Specifier) {
    return {
      dir: dirname(file),
      dirname: dirname(file),
      file: file.slice(dirname(file).length + 1),
      filename: file,
      main: file === this.#entryFile,
      path: file,
      require: this.#requireFor(compartment, file),
      resolve: (specifier: string) => {
        const resolved = this.#resolve(specifier, file, compartment, false);
        // A built-in resolves to its own name.
        return isAbsolute(resolved) ? pathToFileURL(resolved).href : resolved;
      },
      resolveSync: (specifier: string) =>
        this.#resolve(specifier, file, compartment, false),
      url: pathToFileURL(file).href,
    };
  }
}

/**
 * Gives `compartment`'s global object each of `names` as the `globals`
 * option would, but made by `make` on its first read or write: a compartment
 * reads few of them, and making each (a view, a checked proxy, its share in
 * the membrane) costs every compartment. Until then it's an accessor, which
 * settles into the data property the option makes. A name the compartment
 * has already (`Date`), or one a module exports too (`process`), is set at
 * once.
 */
const giveGlobalsWhenUsed = (
  compartment: Compartment,
  names: readonly string[],
  make: (name: string) => unknown,
) => {
  const own = compartment.globalThis;
  for (const name of names) {
    const settle = (value: unknown) =>
      Reflect.defineProperty(own, name, {
        configurable: true,
        enumerable: true,
        value,
        writable: true,
      });
    if (Object.hasOwn(own, name) || GLOBALS_ALSO_MODULES.includes(name)) {
      settle(make(name));
    } else {
      // Made once, kept for a getter read off the accessor and called
      // again, or for a global object its code froze first.
      let made: { value: unknown } | undefined;
      Object.defineProperty(own, name, {
        configurable: true,
        enumerable: true,
        get: () => {
          if (made === undefined) {
            made = { value: make(name) };
            settle(made.value);
          }
          return made.value;
        },
        set: (value: unknown) => {
          if (!settle(value)) {
            throw new TypeError(
              `Cannot assign to read only property '${name}'`,
            );
          }
          made = { value };
        },
      });
    }
  }
};

/**
 * Names the compartment's own global object wherever the host's names its
 * own (`global`, `self`), so none reaches the host's.
 */
const ownGlobalObject = (compartment: Compartment) => {
  const own = compartment.globalThis;
  for (const name of GLOBAL_OBJECT_NAMES) {
    if (name !== "globalThis") {
      Object.defineProperty(own, name, {
        configurable: true,
        value: own,
        writable: true,
      });
    }
  }
};

/**
 * Checks each use of `compartment`'s own evaluators, which run a string as
 * code in it: `eval`, `Function` and `Compartment`, whose compartments name
 * what they evaluate by `named` too. A function's `constructor` is the shared
 * `Function`, which lockdown makes throw.
 */
const checkEvaluators = (
  compartment: Compartment,
  check: Check,
  named: Transform,
) => {
  const own = compartment.globalThis as Record<string, AnyFunction>;
  for (const name of ["Compartment", "Function", "eval"] as const) {
    const real = own[name] as AnyFunction;
    Object.defineProperty(own, name, {
      configurable: true,
      value: checkedEvaluator(
        name,
        name === "Compartment" ? namingCompartments(real, named) : real,
        () => check({ kind: "eval", name }),
      ),
      writable: true,
    });
  }
};

type AnyFunction = (...args: unknown[]) => unknown;

/** A source transform, as SES runs one on code before it evaluates it. */
type Transform = (source: string) => string;

/** SES's getter of a compartment's global object, taken before any package runs. */
const globalThisOf = (() => {
  const get = Reflect.getOwnPropertyDescriptor(
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
    Compartment.prototype,
    "globalThis",
  )?.get;
  if (get === undefined) {
    throw new Error("sandbox: Compartment has no globalThis getter");
  } else {
    return get;
  }
})();

/**
 * `real`, a `Compartment`, making compartments that name the code they
 * evaluate by `named`, and whose own `Compartment` does the same: a stack
 * names code as its last `//# sourceURL` says, so code could otherwise name
 * itself as any module.
 */
const namingCompartments = (
  real: AnyFunction,
  named: Transform,
): AnyFunction => {
  const naming = {
    Compartment: function (...args: unknown[]) {
      const made = Reflect.construct(
        real,
        [namingOptions(args, named)],
        new.target === naming ? real : new.target,
      ) as Compartment;
      // By SES's own getter: `made`'s prototype is the caller's choice.
      const own = Reflect.apply(globalThisOf, made, []) as Record<
        string,
        AnyFunction
      >;
      Object.defineProperty(own, "Compartment", {
        configurable: true,
        value: namingCompartments(own.Compartment as AnyFunction, named),
        writable: true,
      });
      return made;
    },
  }.Compartment;
  // `instanceof` answers as the real one's.
  naming.prototype = real.prototype;
  return naming;
};

/**
 * `new Compartment`'s arguments, either form, as options whose transforms
 * end with `named`. SES runs `transforms` then `__shimTransforms__` on what
 * `evaluate`, `eval` and `Function` run, and only the latter on modules.
 */
const namingOptions = (args: readonly unknown[], named: Transform) => {
  const [first, modules, options] = args;
  // Each read once, so a getter or a proxy can't answer SES otherwise.
  const given: Record<string, unknown> =
    args.length === 1 &&
    typeof first === "object" &&
    first !== null &&
    "__options__" in first
      ? { ...first }
      : { ...(options as object), globals: first, modules };
  return {
    ...given,
    __options__: true,
    __shimTransforms__: [...[given.__shimTransforms__ ?? []].flat(), named],
    transforms: [given.transforms ?? []].flat(),
  };
};

/**
 * The evaluator `real`, checked by `check` each time it's called: a
 * function of its own, never a proxy, whose target a formatter would show
 * (`showProxy`).
 */
const checkedEvaluator = (
  name: "Compartment" | "Function" | "eval",
  real: AnyFunction,
  check: () => void,
): AnyFunction => {
  if (name === "eval") {
    // Which `new` can't call.
    return {
      eval: (...args: unknown[]) => {
        check();
        return Reflect.apply(real, undefined, args);
      },
    }.eval;
  }
  const run = (newTarget: unknown, args: unknown[]) => {
    check();
    return newTarget === undefined
      ? Reflect.apply(real, undefined, args)
      : Reflect.construct(
          real,
          args,
          (newTarget === checked ? real : newTarget) as AnyFunction,
        );
  };
  // Named as the real one.
  const checked: AnyFunction =
    name === "Function"
      ? {
          Function: function (...args: unknown[]) {
            return run(new.target, args);
          },
        }.Function
      : {
          Compartment: function (...args: unknown[]) {
            return run(new.target, args);
          },
        }.Compartment;
  // `instanceof` answers as the real one's.
  checked.prototype = real.prototype;
  return checked;
};

/** A module SES links: one it compiles, or one already made elsewhere. */
type ModuleDescriptor =
  | {
      readonly importMeta?: object;
      readonly source: object;
      readonly specifier?: Specifier;
    }
  | { readonly compartment: Compartment; readonly namespace: Specifier };

/** A module SES runs by calling `execute`, as it does a module Bun made. */
type VirtualModuleSource = {
  readonly execute: (
    exports: Record<string, unknown>,
    compartment: Compartment,
  ) => void;
  readonly exports: readonly string[];
  readonly imports: readonly string[];
  readonly reexports: readonly string[];
};

/**
 * A source whose exports are `namespace`'s members, and its default
 * `namespace` itself unless it has its own. Node exports only a host
 * module's enumerable members, so reads no getter it hides, such as
 * `crypto.fips`, which warns.
 */
const namespaceSource = (namespace: unknown): VirtualModuleSource => {
  const names = exportableNames(namespace).filter(
    (name) =>
      ON_BUN || Object.prototype.propertyIsEnumerable.call(namespace, name),
  );
  return {
    execute: (exports) => {
      assignNamespace(exports, names, namespace);
    },
    exports: [...names, "default"],
    imports: [],
    reexports: [],
  };
};

const isObjectLike = (value: unknown): value is Record<string, unknown> =>
  (typeof value === "object" && value !== null) || typeof value === "function";

/** The names `namespace`, the ES module `file`'s, exports: it must have started. */
const namespaceKeys = (file: Specifier, namespace: object): string[] => {
  try {
    return Object.keys(namespace);
  } catch (error) {
    throw new Error(
      `require of ${file}, an ES module that hasn't run yet (an import cycle): import it instead`,
      { cause: error },
    );
  }
};

/** A data file's source: its value as the default export, and its members by name. */
const dataSource = (value: unknown): VirtualModuleSource => {
  const names = exportableNames(value);
  return {
    execute: (exports) => {
      copyMembers(exports, names, isObjectLike(value) ? value : {});
      exports.default = value;
    },
    exports: [...names, "default"],
    imports: [],
    reexports: [],
  };
};

/** The error for a use of `file`, a module tree-shaking left out. */
const leftOut = (file: string) =>
  new Error(
    `sandbox: ${file} was tree-shaken out of the graph, as no code read what it exports: import what you use from it by name`,
  );

/**
 * The source of `file`, which tree-shaking left out: each of `names` one
 * revoked proxy, which throws on every use but `typeof`, truthiness and
 * `===`, standing in for the links of the modules that re-export it.
 */
const droppedSource = (
  file: string,
  names: readonly string[],
): VirtualModuleSource => ({
  execute: (exports) => {
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
    const target = harden(() => file);
    const { proxy, revoke } = Proxy.revocable(target, {});
    revoke();
    copyMembers(
      exports,
      names,
      Object.fromEntries(names.map((name) => [name, proxy])),
    );
  },
  exports: [...names],
  imports: [],
  reexports: [],
});

/** Sets each of `names` in a module's `exports` to that member of `members`. */
const copyMembers = (
  exports: Record<string, unknown>,
  names: readonly string[],
  members: Record<string, unknown>,
) => {
  for (const name of names) {
    exports[name] = members[name];
  }
};

/** A source whose exports are those of the ES module namespace `namespace`. */
const esModuleSource = (
  namespace: Record<string, unknown>,
): VirtualModuleSource => {
  const names = exportableNames(namespace);
  return {
    execute: (exports) => {
      for (const name of names) {
        exports[name] = namespace[name];
      }
      exports.default = namespace.default;
    },
    exports: [...names, "default"],
    imports: [],
    reexports: [],
  };
};

/**
 * The name `file`'s code gives its frames: its path, with what a frame or
 * SES would read otherwise (`(`, `:`, a newline, `import(`, an HTML
 * comment) as `%` and its code, so `placeOnStack` reads each module's frames
 * as its, whatever its path.
 */
const sourceUrlOf = (file: Specifier) =>
  file.replace(/[^\w/.\-~@+,=]/gu, (character) => {
    const encoded = encodeURIComponent(character);
    return encoded === character
      ? `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`
      : encoded;
  });

/** The sandbox's own files' directory, by the frame reading the stack. */
const OWN_DIRECTORY = dirname(framesOnStack(1)[0]?.file ?? "");

/** How many frames `checkOnStack` reads, past the sandbox's own. */
const STACK_DEPTH = 200;

/** Each member of `value` an `import { … }` can name. */
const exportableNames = (value: unknown): string[] =>
  isObjectLike(value)
    ? Object.getOwnPropertyNames(value).filter(
        (name) => name !== "default" && IDENTIFIER.test(name),
      )
    : [];

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/**
 * Sets a module's exports from `value`: each of `names`, and `default` as
 * Bun gives it (`value.default` for a module compiled from ES module syntax,
 * else `value`).
 */
const assignNamespace = (
  exports: Record<string, unknown>,
  names: readonly string[],
  value: unknown,
) => {
  const members = isObjectLike(value) ? value : {};
  for (const name of names) {
    if (name !== "default") {
      exports[name] = members[name];
    }
  }
  exports.default =
    members.__esModule === true && "default" in members
      ? members.default
      : value;
};

const notFound = (specifier: string, referrer: Specifier) =>
  Object.assign(
    new Error(`Cannot find module '${specifier}' from '${referrer}'`),
    { code: "MODULE_NOT_FOUND" },
  );
