// Bound functions, for `checkOnStack`. A function bound to native code
// (`Reflect.set.bind(Reflect, URL.prototype, "toString", f)`) runs with no
// frame of its own: whoever calls it would make its writes. Bound here, it
// runs as the code that bound it: its calls run through a frame of this
// file's, and `binder` names who bound it. See
// docs/architecture/RUNTIME-SANDBOX.md.

import { fileURLToPath } from "node:url";

type AnyFunction = (...args: unknown[]) => unknown;

/** Who bound each bound native function running now, innermost last. */
const binders: unknown[] = [];

let attribution:
  | {
      /** Who runs now, as `checkOnStack` finds them. */
      readonly who: () => unknown;
      /** Whether `fn` runs with no frame of its own: native code, a proxy. */
      readonly isNative: (fn: object) => boolean;
    }
  | undefined;

/**
 * The sandbox's own functions a compartment can reach that run with no frame
 * a stack names (a proxy's traps): as native code does, each runs as whoever
 * calls it, so, bound or handed on, as who bound or handed it.
 */
const frameless = new WeakSet<object>();

/** Marks `fn` as one of the sandbox's frameless functions (`isFrameless`). */
export const addFrameless = <T extends object>(fn: T): T => {
  frameless.add(fn);
  return fn;
};

/** The source of each function `markFrameless` found: lockdown makes many of one source (a setter per frozen member), some on what no global names. */
const framelessSources = new Set<string>();

/** Each function's source (`Function.prototype.toString`'s, as it was first), as `markFrameless` gave it. */
let sourceOf: (fn: object) => string = () => "";

/**
 * Marks every function `root` reaches through its members that isn't
 * native code (lockdown's own: the setters it puts on frozen intrinsics, its
 * helpers) as frameless: none is a module's, so a stack names none of them.
 */
export const markFrameless = (
  root: object,
  isNative: (fn: object) => boolean,
  sources: (fn: object) => string,
) => {
  sourceOf = sources;
  const seen = new Set<object>();
  const visit = (next: object) => {
    if (seen.has(next)) {
      return;
    }
    seen.add(next);
    if (typeof next === "function" && !isNative(next)) {
      frameless.add(next);
      framelessSources.add(sourceOf(next));
    }
    for (const key of Reflect.ownKeys(next)) {
      const found = Reflect.getOwnPropertyDescriptor(next, key);
      for (const value of [found?.value, found?.get, found?.set]) {
        if (
          (typeof value === "object" && value !== null) ||
          typeof value === "function"
        ) {
          visit(value);
        }
      }
    }
  };
  visit(root);
};

/**
 * Whether `fn` runs as whoever calls it: native code, a sandbox trap, or
 * lockdown's own. A module's function of one of lockdown's sources is
 * taken as one too: its own frame still names it.
 */
export const isFrameless = (fn: object, isNative: (fn: object) => boolean) =>
  frameless.has(fn) || isNative(fn) || framelessSources.has(sourceOf(fn));

/** Who bound the innermost bound native function running now, for an `isBoundFrame` frame. */
export const binder = (): unknown => binders.at(-1);

/**
 * A frame on the stack: its function's name, its file, and whether it only
 * awaits what runs (an async caller's, which isn't running).
 */
export type Frame = {
  readonly awaits: boolean;
  readonly file: string;
  readonly name: string;
};

/**
 * The file a call site runs, as a path: its code's last `//# sourceURL`
 * where it has one (V8 gives evaluated code no file name), and an ES
 * module's `file:` URL (Node's) as its path, as Bun names it.
 */
const fileOf = (site: NodeJS.CallSite): string => {
  const name = String(site.getScriptNameOrSourceURL() ?? "");
  if (name.startsWith("file://")) {
    try {
      return fileURLToPath(name);
    } catch {
      // Not a path (`file://host/`): no file of the graph's.
    }
  }
  return name;
};

/**
 * The stack's frames, innermost first, `depth` deep, as the engine's call
 * sites give them: never from a stack's text, where a function's name can
 * hold anything, frames among it.
 */
export const framesOnStack = (depth: number): Frame[] => {
  const { prepareStackTrace, stackTraceLimit } = Error;
  let frames: Frame[] = [];
  Error.stackTraceLimit = depth;
  Error.prepareStackTrace = (_error, sites) => {
    frames = sites.map((site) => ({
      awaits: site.isAsync() === true,
      file: fileOf(site),
      name: String(site.getFunctionName() ?? ""),
    }));
    return "";
  };
  try {
    // Read, as an engine may build a stack only once it's asked for.
    void new Error("the stack").stack;
  } finally {
    Error.prepareStackTrace = prepareStackTrace;
    Error.stackTraceLimit = stackTraceLimit;
  }
  return frames;
};

/**
 * Whether a call in tail position keeps its caller's frame: strict code's
 * tail calls drop it unless the engine is told not to
 * (`BUN_JSC_useTailCalls=0`), and a use would then be its caller's.
 */
export const keepsCallers = (): boolean => {
  const callee = () =>
    framesOnStack(4).some((frame) => frame.name === "tailCaller");
  return {
    tailCaller() {
      return callee();
    },
  }.tailCaller();
};

/** This file, as a stack names it. */
const BOUND_FILE = framesOnStack(2)[1]?.file;

/** Whether `frame` runs a bound native function, as who bound it. */
export const isBoundFrame = (frame: Frame) =>
  BOUND_FILE !== undefined &&
  frame.name === "runBound" &&
  frame.file === BOUND_FILE;

/**
 * Makes `Function.prototype.bind` give, for a native function, a function
 * that runs it as who bound it. Before lockdown, which freezes it; binding
 * is as it was until `attributeBinds`.
 */
export const bindAsTheBinder = () => {
  const descriptor = Reflect.getOwnPropertyDescriptor(
    Function.prototype,
    "bind",
  );
  const bind = descriptor?.value as AnyFunction | undefined;
  if (descriptor === undefined || bind === undefined) {
    return;
  }
  Reflect.defineProperty(Function.prototype, "bind", {
    ...descriptor,
    // A method, as the original: no `prototype`, and not a constructor.
    value: {
      bind(this: unknown, thisArg: unknown, ...args: unknown[]): unknown {
        const bound = Reflect.apply(bind, this, [thisArg, ...args]) as object;
        if (
          attribution === undefined ||
          typeof this !== "function" ||
          !isFrameless(this, attribution.isNative)
        ) {
          return bound;
        }
        const who = attribution.who();
        return who === undefined ? bound : asBinder(bound, who);
      },
    }.bind,
  });
};

/** Starts attributing what a bound native function does to who bound it. */
export const attributeBinds = (
  who: () => unknown,
  isNative: (fn: object) => boolean,
) => {
  attribution = { isNative, who };
};

/** `Function.prototype[Symbol.hasInstance]`, as it was before any package ran. */
const ordinaryHasInstance = Function.prototype[Symbol.hasInstance];

/** Each function `asCaller` gave, by the function and who handed it. */
const handed = new WeakMap<object, Map<unknown, object>>();

/**
 * `fn`, a native function code hands on (a listener, a timer's callback),
 * run as that code: what it does when another calls it is the hander's.
 * The same for each hander, so it can be removed as it was added.
 */
/** Every function `asCaller` gave for `fn`, each hander's. */
export const handedForms = (fn: object): object[] => [
  ...(handed.get(fn)?.values() ?? []),
];

export const asCaller = (fn: object): object => {
  const who = attribution?.who();
  if (who === undefined) {
    return fn;
  }
  let byWho = handed.get(fn);
  if (byWho === undefined) {
    byWho = new Map();
    handed.set(fn, byWho);
  }
  let made = byWho.get(who);
  if (made === undefined) {
    made = asBinder(fn, who);
    byWho.set(who, made);
  }
  return made;
};

/**
 * `args`'s items, as a new array: a trap's arguments, which whoever calls
 * the trap itself (a formatter's `showProxy` hands traps out) may have
 * made, so the membrane's own callbacks never reach its methods
 * (`args.map`).
 */
export const listOf = (args: ArrayLike<unknown>): unknown[] => {
  const list: unknown[] = [];
  const { length } = args;
  for (let index = 0; index < length; index += 1) {
    list.push(args[index]);
  }
  return list;
};

/** `key`, as the engine hands a trap one: a string or a symbol, never an object that names one member to a check and another to what it checks. */
const keyOf = (key: unknown): string | symbol => {
  if (typeof key !== "string" && typeof key !== "symbol") {
    throw new TypeError("sandbox: a property key is a string or a symbol");
  }
  return key;
};

/** `descriptor`'s fields, each read once, as a plain object: as the engine hands a trap one. */
export const plainDescriptor = (
  descriptor: PropertyDescriptor,
): PropertyDescriptor => {
  const plain: PropertyDescriptor = {};
  if (Reflect.has(descriptor, "configurable")) {
    plain.configurable = Boolean(descriptor.configurable);
  }
  if (Reflect.has(descriptor, "enumerable")) {
    plain.enumerable = Boolean(descriptor.enumerable);
  }
  if (Reflect.has(descriptor, "writable")) {
    plain.writable = Boolean(descriptor.writable);
  }
  if (Reflect.has(descriptor, "value")) {
    plain.value = descriptor.value;
  }
  if (Reflect.has(descriptor, "get")) {
    plain.get = descriptor.get as () => unknown;
  }
  if (Reflect.has(descriptor, "set")) {
    plain.set = descriptor.set as (value: unknown) => void;
  }
  return plain;
};

/**
 * `traps`, with each one's key, and a descriptor, taken as the engine hands
 * them: whoever calls a trap itself (a formatter's `showProxy` hands traps
 * out) passes what it likes.
 */
const keyedTraps = <T extends object>(
  traps: ProxyHandler<T>,
): ProxyHandler<T> => {
  const {
    defineProperty,
    deleteProperty,
    get,
    getOwnPropertyDescriptor,
    has,
    set,
  } = traps;
  const keyed: ProxyHandler<T> = { ...traps };
  // Read here, not in the trap: a list's own traps run as whoever's trap
  // reads it (a bound function's runs as its binder).
  const { apply, construct } = traps;
  if (apply) {
    keyed.apply = (target, self, args) => apply(target, self, listOf(args));
  }
  if (construct) {
    keyed.construct = (target, args, newTarget) =>
      construct(target, listOf(args), newTarget);
  }
  if (defineProperty) {
    keyed.defineProperty = (target, key, descriptor) =>
      defineProperty(target, keyOf(key), plainDescriptor(descriptor));
  }
  if (deleteProperty) {
    keyed.deleteProperty = (target, key) => deleteProperty(target, keyOf(key));
  }
  if (get) {
    keyed.get = (target, key, receiver) => get(target, keyOf(key), receiver);
  }
  if (getOwnPropertyDescriptor) {
    keyed.getOwnPropertyDescriptor = (target, key) =>
      getOwnPropertyDescriptor(target, keyOf(key));
  }
  if (has) {
    keyed.has = (target, key) => has(target, keyOf(key));
  }
  if (set) {
    keyed.set = (target, key, value, receiver) =>
      set(target, keyOf(key), value, receiver);
  }
  return keyed;
};

/**
 * A proxy's traps, frozen, each taking a key and a descriptor as the engine
 * hands them: a formatter shows a proxy's handler (`showProxy`), and
 * compartments share the sandbox's proxies.
 */
export const fixedTraps = <T extends object>(
  traps: ProxyHandler<T>,
): ProxyHandler<T> => {
  const keyed = keyedTraps(traps);
  // Each trap too: a stack names a function by its `name` as it is then.
  for (const trap of Object.values(keyed)) {
    addFrameless(Object.freeze(trap));
  }
  return Object.freeze(keyed);
};

/** `bound`, run as `who`. */
const asBinder = (bound: object, who: unknown): object => {
  // `instanceof` as the bound function answers it: a proxy has no bound
  // target, so the language would read the `prototype` it lacks.
  // The language's own, never one `bound` was given: that would run on it.
  const hasInstance = addFrameless(
    Object.freeze((value: unknown) =>
      Reflect.apply(ordinaryHasInstance, bound, [value]),
    ),
  );
  const proxy: object = new Proxy(
    bound,
    fixedTraps({
      // Named, and not a tail call, so its frame is on the stack while the
      // native function runs: `isBoundFrame`.
      apply: {
        runBound(_target: object, self: unknown, args: unknown[]): unknown {
          binders.push(who);
          try {
            // `bound`, never the trap's target: a formatter showing the
            // proxy (`showProxy`) hands its traps out, to call on anything.
            const result = Reflect.apply(bound as AnyFunction, self, args);
            return result;
          } finally {
            binders.pop();
          }
        },
      }.runBound,
      construct: {
        runBound(_target: object, args: unknown[], newTarget: object): object {
          binders.push(who);
          try {
            const made = Reflect.construct(
              bound as AnyFunction,
              args,
              (newTarget === proxy ? bound : newTarget) as AnyFunction,
            ) as object;
            return made;
          } finally {
            binders.pop();
          }
        },
      }.runBound,
      get: (_target, key) =>
        // On the proxy, never `bound`, which runs as whoever calls it.
        key === Symbol.hasInstance
          ? hasInstance
          : Reflect.get(bound, key, proxy),
    }),
  );
  return proxy;
};
