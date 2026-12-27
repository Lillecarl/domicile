// The membrane between the compartments and the host's objects (`Buffer`,
// `URL`, built-in modules, what their calls return), which every compartment
// shares: one compartment changing one would change what another calls.
// Each host object reaches a compartment wrapped, and each object of a
// compartment's reaches the host wrapped too, so neither side holds the
// other's objects as they are. A write to a host object reachable from the
// host's own (a shared one) is checked as `eval`, for the compartment that
// makes it; one an object a call made is the caller's to change. See
// docs/architecture/RUNTIME-SANDBOX.md.

import "ses";
import { types } from "node:util";

import {
  addFrameless,
  asCaller,
  fixedTraps,
  handedForms,
  isFrameless,
  listOf,
  plainDescriptor,
} from "./bound.ts";

type AnyFunction = (...args: unknown[]) => unknown;

/** What formats a value (`util.inspect`, the console) calls on it, if it has it. */
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

type Key = string | symbol;

const isObjectLike = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function";

/** Checks a write to the shared host object `name` names, for the compartment making it. */
export type OnWrite = (name: string) => void;

/**
 * The language's intrinsics as lockdown froze them (`Object.prototype`,
 * `Array`, `Promise.prototype.then`), and host objects as hardened, which
 * reach nothing that changes: shared as they are. Adds each frozen object
 * `roots` reach through frozen objects to `found`.
 */
export const addFrozen = (found: WeakSet<object>, roots: unknown[]) => {
  const pending: unknown[] = [...roots];
  while (pending.length > 0) {
    const value = pending.pop();
    if (!isObjectLike(value) || found.has(value) || !Object.isFrozen(value)) {
      continue;
    }
    found.add(value);
    pending.push(Reflect.getPrototypeOf(value));
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
      if (descriptor !== undefined) {
        pending.push(descriptor.value, descriptor.get, descriptor.set);
      }
    }
  }
};

/** The language's own promises, whose results a compartment gets wrapped. */
const PROMISE_THEN = Promise.prototype.then;

/**
 * The language's own globals, as a compartment starts with them: none of
 * the host's (`Bun`, `process`). Taken as this module loads, before
 * lockdown, they are the start compartment's own (`Date`, `Math`).
 */
// biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
const LANGUAGE: Record<string, unknown> = new Compartment().globalThis;

/** Never a proxy, whose `getPrototypeOf` trap would run its owner's code. */
const isPromise = (value: object) =>
  !isProxy(value) && Reflect.getPrototypeOf(value) === Promise.prototype;

/**
 * The language's methods that work on any object, through its members
 * (`Array.prototype.push`): called on a shared host object's wrapper itself,
 * so a write they make reaches its checks.
 */
const GENERIC_METHODS = new Set<unknown>(
  [Array.prototype, Object.prototype].flatMap((prototype) =>
    Reflect.ownKeys(prototype)
      .map((key) => Reflect.getOwnPropertyDescriptor(prototype, key)?.value)
      .filter((value) => typeof value === "function"),
  ),
);

/**
 * Whether `fn` is `Function.prototype`'s `apply`, `bind` or `call`: what
 * calls a function, as it is. Read as they are now, as `bound.ts` changes
 * `bind`.
 */
const isFunctionMethod = (fn: unknown) =>
  fn === Function.prototype.apply ||
  fn === Function.prototype.bind ||
  fn === Function.prototype.call;

/**
 * The language's functions that take what they act on as an argument, not
 * as `this` (`Object.defineProperty`, `Reflect.set`), as `globals` hold
 * them: never given the host's objects unwrapped.
 */
const staticFunctionsOf = (globals: Record<string, unknown>) =>
  [
    ...[
      "AggregateError",
      "Array",
      "ArrayBuffer",
      "Atomics",
      "BigInt",
      "Boolean",
      "DataView",
      "Date",
      "Error",
      "EvalError",
      "FinalizationRegistry",
      "Function",
      "Intl",
      "Iterator",
      "JSON",
      "Map",
      "Math",
      "Number",
      "Object",
      "Promise",
      "Proxy",
      "RangeError",
      "ReferenceError",
      "Reflect",
      "RegExp",
      "Set",
      "SharedArrayBuffer",
      "String",
      "Symbol",
      "SyntaxError",
      "TypeError",
      "URIError",
      "WeakMap",
      "WeakRef",
      "WeakSet",
    ].map((name) => globals[name]),
    // %TypedArray%, with `from` and `of`.
    Reflect.getPrototypeOf(globals.Uint8Array as object),
  ]
    .filter(isObjectLike)
    .flatMap((holder) =>
      Reflect.ownKeys(holder)
        .map((key) => Reflect.getOwnPropertyDescriptor(holder, key)?.value)
        .filter((value) => typeof value === "function"),
    );

/**
 * The language's methods that change an object's own data, which only that
 * kind of object holds (a map's entries, a date's time, an array buffer's
 * bytes): on a shared host object, a write.
 */
const MUTATORS = new Set<unknown>(
  (
    [
      [
        Map.prototype,
        ["clear", "delete", "getOrInsert", "getOrInsertComputed", "set"],
      ],
      [Set.prototype, ["add", "clear", "delete"]],
      [
        WeakMap.prototype,
        ["delete", "getOrInsert", "getOrInsertComputed", "set"],
      ],
      [WeakSet.prototype, ["add", "delete"]],
      [
        Reflect.getPrototypeOf(Uint8Array.prototype),
        ["copyWithin", "fill", "reverse", "set", "sort"],
      ],
      [Uint8Array.prototype, ["setFromBase64", "setFromHex"]],
      [ArrayBuffer.prototype, ["resize", "transfer", "transferToFixedLength"]],
      [SharedArrayBuffer.prototype, ["grow"]],
      [RegExp.prototype, ["compile"]],
    ] as const
  )
    .flatMap(([prototype, names]) =>
      names.map((name) => Reflect.get(prototype as object, name) as unknown),
    )
    // Those this Bun has.
    .filter((method) => typeof method === "function"),
);
for (const prototype of [Date.prototype, DataView.prototype]) {
  for (const key of Reflect.ownKeys(prototype)) {
    if (typeof key === "string" && key.startsWith("set")) {
      MUTATORS.add(Reflect.get(prototype, key));
    }
  }
}

/** `Function.prototype.toString`, as it was before any package ran. */
const functionText = Function.prototype.toString;

/** Each function's source, as `Function.prototype.toString` gave it first. */
const sources = new WeakMap<object, string>();

export const sourceOf = (fn: object): string => {
  let source = sources.get(fn);
  if (source === undefined) {
    try {
      source = String(Reflect.apply(functionText, fn, []));
    } catch {
      source = "";
    }
    sources.set(fn, source);
  }
  return source;
};

/** Whether `fn` is native code, which reads what it's given without a proxy's traps. */
export const isNative = (fn: object): boolean =>
  /\{\s*\[native code\]\s*\}\s*$/u.test(sourceOf(fn));

/**
 * The host's native functions that remove a listener: given one handed by
 * another file than added it (each hander's is its own function), they remove
 * each hander's, as one function is added and removed in plain Bun. Only
 * native ones, which call nothing a package can reach with what they're
 * given: a JavaScript remover hands each form on (`EventEmitter`'s emits
 * `removeListener` with it, `Readable`'s calls `Stream.prototype`'s), where
 * another file's form would run as that file.
 */
const REMOVERS = new Set<unknown>([EventTarget.prototype.removeEventListener]);

/**
 * Counts `fn`, a function that removes a listener, among `REMOVERS`: one the
 * sandbox makes or takes before any package runs, never one a package could
 * name.
 */
export const removesListeners = (fn: object): void => {
  REMOVERS.add(fn);
};

/**
 * The host's functions that structured-clone their first argument
 * (`structuredClone`, `postMessage`, a child's `send`): see `clonesArguments`.
 */
const CLONERS = new Set<unknown>();

/**
 * Has the host function `fn` get its first argument as the data a structured
 * clone reads of it, made of the host's and compartments' own objects: never
 * a wrapper or a stand-in, which are proxies, which a clone refuses.
 */
export const clonesArguments = (fn: unknown) => {
  CLONERS.add(fn);
};

/**
 * Has `made` clone its first argument as `raw` does, when `raw` does: a
 * view's own form of a host function (`process.send`), which calls it with
 * what it's given.
 */
export const clonesAs = (made: unknown, raw: unknown) => {
  if (CLONERS.has(raw)) {
    CLONERS.add(made);
  }
};

/** Defines `key` on `copy`, an object the membrane just made. */
const defineOnCopy = (
  copy: object,
  key: PropertyKey,
  descriptor: PropertyDescriptor,
) => Reflect.defineProperty(copy, key, descriptor);

/** What a structured clone takes as it is: it copies them itself. */
const isCloneLeaf = (value: object) =>
  types.isDate(value) ||
  types.isRegExp(value) ||
  types.isAnyArrayBuffer(value) ||
  ArrayBuffer.isView(value) ||
  types.isNativeError(value) ||
  types.isBoxedPrimitive(value);

const mapEntries = Map.prototype.entries;
const setValues = Set.prototype.values;

/** `util.types.isProxy`, as it was before any package ran. */
const isProxy = types.isProxy;

/** The most members `isCopyable` reads of one value, past which it gives a stand-in. */
const COPY_LIMIT = 10_000;

/**
 * Whether `value` is arrays and plain objects, down to what they hold that
 * is neither, each member a value (no getter or setter). A compartment's
 * such value reaches the host as a copy: native code reads it without a
 * proxy's traps (`util.styleText`'s formats, a bundler plugin's result, the
 * options it takes), so a stand-in would read as empty.
 */
const isCopyable = (value: unknown, objects: boolean): boolean => {
  const seen = new Set<object>();
  const pending: unknown[] = [value];
  let read = 0;
  let any = false;
  while (pending.length > 0) {
    const item = pending.pop();
    if (
      !isObjectLike(item) ||
      !isPlain(item) ||
      !(objects || Array.isArray(item))
    ) {
      continue;
    } else if (seen.has(item)) {
      // One that holds itself can't be copied as it is.
      return false;
    }
    any = true;
    seen.add(item);
    for (const key of Reflect.ownKeys(item)) {
      read += 1;
      const descriptor = Reflect.getOwnPropertyDescriptor(item, key);
      if (
        read > COPY_LIMIT ||
        descriptor === undefined ||
        !("value" in descriptor)
      ) {
        return false;
      }
      pending.push(descriptor.value);
    }
  }
  return any;
};

/** An array or an object of the language's own kind, whose members are all it holds. */
const isPlain = (value: object) => {
  if (isProxy(value)) {
    // Its members are what its traps answer, which a copy can't keep.
    return false;
  }
  const prototype = Reflect.getPrototypeOf(value);
  return Array.isArray(value)
    ? prototype === Array.prototype
    : prototype === Object.prototype || prototype === null;
};

/**
 * A compartment's regular expression or date, which the host gets a copy
 * of: native code reads its value (a `Bun.build` plugin's filter).
 */
const isPattern = (value: object) => {
  if (isProxy(value)) {
    return false;
  }
  const prototype = Reflect.getPrototypeOf(value);
  return prototype === RegExp.prototype || prototype === Date.prototype;
};

/** `Date.prototype.getTime`, as it was before any package ran. */
const timeOf = Date.prototype.getTime;

/** A copy of the pattern `value`, which holds nothing of the compartment's but its value. */
const copyOfPattern = (value: object): object => {
  if (Reflect.getPrototypeOf(value) === Date.prototype) {
    return new Date(Reflect.apply(timeOf, value, []) as number);
  }
  // From its internal source and flags, which no member of its can change.
  const copy = new RegExp(value as RegExp);
  copy.lastIndex = (value as RegExp).lastIndex;
  return copy;
};

/** Each boxed primitive's `valueOf`, as it was before any package ran. */
const BOXED_VALUES = [
  [types.isNumberObject, Number.prototype.valueOf],
  [types.isStringObject, String.prototype.valueOf],
  [types.isBooleanObject, Boolean.prototype.valueOf],
  [types.isBigIntObject, BigInt.prototype.valueOf],
] as const;

/** The primitive a boxed primitive but a symbol holds, read past its members. */
const boxedValue = (value: object): unknown => {
  const [, unboxed] = BOXED_VALUES.find(([is]) => is(value)) ?? [];
  return unboxed === undefined ? undefined : Reflect.apply(unboxed, value, []);
};

/** An array buffer, whose members are bytes. */
const isArrayBuffer = types.isAnyArrayBuffer;

const isView = ArrayBuffer.isView;

const isDataView = types.isDataView;

const TypedArray = Reflect.getPrototypeOf(LANGUAGE.Uint8Array as object) as {
  prototype: object;
};

/** A getter of `prototype`'s, as it was before any package ran. */
const getterOf = (prototype: object, key: Key) =>
  Reflect.getOwnPropertyDescriptor(prototype, key)?.get as AnyFunction;

const VIEW_GETTERS = {
  dataView: ["buffer", "byteOffset", "byteLength"].map((key) =>
    getterOf(DataView.prototype, key),
  ),
  kind: getterOf(TypedArray.prototype, Symbol.toStringTag),
  typedArray: ["buffer", "byteOffset", "length"].map((key) =>
    getterOf(TypedArray.prototype, key),
  ),
};

/** Each kind of typed array, by name. */
const TYPED_ARRAYS = new Map(
  [
    "BigInt64Array",
    "BigUint64Array",
    "Float16Array",
    "Float32Array",
    "Float64Array",
    "Int8Array",
    "Int16Array",
    "Int32Array",
    "Uint8Array",
    "Uint8ClampedArray",
    "Uint16Array",
    "Uint32Array",
  ]
    .map((name) => [name, LANGUAGE[name]] as const)
    .filter(
      (entry): entry is readonly [string, AnyFunction] =>
        typeof entry[1] === "function",
    ),
);

/**
 * The prototypes binary data crosses as itself, or as a new view, with: the
 * language's and `Buffer`'s, never one a compartment made, whose methods the
 * host would call on what it holds as it is.
 */
const BINARY_PROTOTYPES = new Set<unknown>([
  ...[...TYPED_ARRAYS.values()].map((kind) => kind.prototype as unknown),
  DataView.prototype,
  ArrayBuffer.prototype,
  SharedArrayBuffer.prototype,
  Buffer.prototype,
]);

/** For each prototype, a constructor whose objects have it. */
const madeWith = new WeakMap<object, AnyFunction>();

const constructorFor = (prototype: object): AnyFunction => {
  let made = madeWith.get(prototype);
  if (made === undefined) {
    made = function made() {
      return undefined;
    };
    made.prototype = prototype;
    madeWith.set(prototype, made);
  }
  return made;
};

/**
 * A new view of `view`'s bytes, of its kind and prototype, that can't gain
 * members: what the other side holds for it, so neither holds the other's
 * object (a member one side gives it, a function the other calls). None if
 * one can't be made (a view whose length follows a resizable buffer's).
 */
const viewOf = (view: object): object | undefined => {
  try {
    const prototype = Reflect.getPrototypeOf(view) as object;
    const [kind, getters] = isDataView(view)
      ? [LANGUAGE.DataView as AnyFunction, VIEW_GETTERS.dataView]
      : [
          TYPED_ARRAYS.get(
            Reflect.apply(VIEW_GETTERS.kind, view, []) as string,
          ),
          VIEW_GETTERS.typedArray,
        ];
    if (kind === undefined) {
      return undefined;
    }
    const made = Reflect.construct(
      kind,
      getters.map((getter) => Reflect.apply(getter, view, [])),
      constructorFor(prototype),
    ) as object;
    return Reflect.preventExtensions(made) ? made : undefined;
  } catch {
    return undefined;
  }
};

/** `Error.isError`, as it was before lockdown took it away. */
const isError =
  (LANGUAGE.Error as { isError?: (value: unknown) => boolean }).isError ??
  ((value: unknown) => value instanceof Error);

/** The language's own error classes but `Error`. */
const ERROR_CLASSES = [
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
].map((name) => LANGUAGE[name] as ErrorConstructor);

/**
 * A new error of the language's own class `error` is an instance of, with
 * its message (an `Error`, for one that isn't an error): what it holds
 * otherwise, whoever made it, left behind.
 */
const copyOfError = (error: { message?: unknown }): Error => {
  let made = LANGUAGE.Error as ErrorConstructor;
  let message = "";
  try {
    made =
      ERROR_CLASSES.find((errorClass) => error instanceof errorClass) ?? made;
    message = typeof error.message === "string" ? error.message : "";
  } catch {
    // A chain or a message it can't read: an `Error`, or none.
  }
  return new made(message);
};

/** `Object.prototype.toString`, which names an object's built-in kind. */
const objectText = Object.prototype.toString;

/** The built-in kinds `Object.prototype.toString` names, past a proxy's. */
const BUILT_IN_KINDS = new Set([
  "Arguments",
  "Boolean",
  "Date",
  "Error",
  "Number",
  "RegExp",
  "String",
]);

/**
 * `value`'s built-in kind (`Error`, `Date`), which a proxy for it would
 * otherwise lose to `Object.prototype.toString`: what its proxy gives as its
 * `Symbol.toStringTag`, if it has none of its own.
 */
const kindOf = (value: object): string | undefined => {
  try {
    const kind = /^\[object (\w+)\]$/u.exec(
      Reflect.apply(objectText, value, []) as string,
    )?.[1];
    return kind !== undefined && BUILT_IN_KINDS.has(kind) ? kind : undefined;
  } catch {
    return undefined;
  }
};

/** A wrapper's own: the host object it wraps, and the shell's fixed members. */
type Wrapped = {
  readonly fixedKeys: Set<Key>;
  readonly host: object;
  readonly wrapper: object;
};

/** A stand-in's own: the compartment's object it stands for. */
type StoodIn = { readonly own: object; readonly standIn: object };

export class Membrane {
  readonly #intrinsics: WeakSet<object>;
  readonly #onWrite: OnWrite;
  /** Shared host objects, by the name a report gives them. */
  readonly #shared = new WeakMap<object, string>();
  /** Each host object's wrapper, and each wrapper's host object. */
  readonly #wrappers = new WeakMap<object, object>();
  readonly #hostOf = new WeakMap<object, object>();
  /** What a compartment's own code threw while the membrane read its values. */
  readonly #ownThrown = new WeakSet<object>();
  /** Each compartment object's stand-in to the host, and each stand-in's object. */
  readonly #standIns = new WeakMap<object, object>();
  readonly #ownOf = new WeakMap<object, object>();
  /** Prototypes each of whose prototypes is frozen. */
  readonly #frozenChains = new WeakSet<object>();
  /** `instanceof` for each wrapped host function. */
  readonly #hasInstance = new WeakMap<object, AnyFunction>();
  /** Each host promise, as the compartment's own promise of its wrapped result. */
  readonly #promises = new WeakMap<object, unknown>();
  readonly #ownPromises = new WeakMap<object, unknown>();
  /** The sandbox's own objects that each side holds as they are (`process.env`, a compartment's `require`). */
  readonly #asItIs = new WeakSet<object>();
  /** Host objects a compartment gets another in place of: see `replace`. */
  readonly #replacements = new WeakMap<object, object>();
  /** Each intrinsic function read from either side's object, called on what it was read from. */
  readonly #methods = new WeakMap<object, object>();
  readonly #ownMethods = new WeakMap<object, object>();
  /** Host functions that only read what they're given (`util.inspect`): given the compartment's objects as they are. */
  readonly #readers = new WeakMap<object, number | undefined>();

  /** The host functions `asLanguage` gave: run on the compartment's own as it is. */
  readonly #hostRunsAsIs = new WeakSet<object>();
  /** Host functions that write to one of what they're given (`util.inherits`): which, and what a report calls the write. */
  readonly #writers = new WeakMap<
    object,
    { target: (args: unknown[]) => unknown; name: string }
  >();
  /** Host setters a compartment read from a descriptor: the member each sets, so a call of one on a shared object is that member's write. */
  readonly #setters = new WeakMap<object, { holder: object; key: Key }>();

  /** See `staticFunctionsOf`. */
  readonly #staticFunctions: Set<unknown>;

  /** Each wrapper, by its shell. */
  readonly #wrapped = new WeakMap<object, Wrapped>();
  /** Each stand-in, by its shell. */
  readonly #stoodIn = new WeakMap<object, StoodIn>();

  /**
   * Every wrapper's traps, one set for all: each finds its wrapper by the
   * shell the engine hands it (`#wrappedBy`), so a wrapper costs no
   * functions of its own.
   */
  readonly #wrapperTraps = fixedTraps<object>({
    apply: (shell, self, items) => {
      const { host } = this.#wrappedBy(shell);
      // Read once, past whatever a caller of the trap itself made.
      const args = listOf(items);
      if (
        isFunctionMethod(host) ||
        this.#staticFunctions.has(host) ||
        (this.#methods.has(host) && !this.#isHostObject(self))
      ) {
        // A language function the compartment holds as well, on what it
        // was given as it is: what it writes reaches the checks.
        return this.#asIs(host, () =>
          Reflect.apply(host as AnyFunction, self, args),
        );
      }
      const target = this.#fromHost(() => this.unwrap(self));
      if (
        this.#methods.has(host) &&
        isObjectLike(target) &&
        GENERIC_METHODS.has(host)
      ) {
        // On the wrapper itself, so its writes reach the checks, and
        // what it finds on its chain (`__lookupSetter__`) is found
        // through them, shared and its setters known.
        return this.#asIs(host, () =>
          Reflect.apply(host as AnyFunction, self, args),
        );
      }
      const given = this.#fromHost(() => {
        if (
          this.#methods.has(host) &&
          isObjectLike(target) &&
          MUTATORS.has(host) &&
          this.#shared.has(target)
        ) {
          this.#write(target, (host as { name: string }).name);
        }
        this.#writes(host, args);
        const setting = this.#setters.get(host);
        if (setting !== undefined) {
          // A module's or a class's own setter changes what it holds, a
          // prototype's what it's called on: a host class's, or one of the
          // language's (lockdown's `Function.prototype.toString`, which
          // defines `toString` on whatever it's called on).
          const on =
            isClassPrototype(setting.holder) ||
            this.#intrinsics.has(setting.holder)
              ? target
              : setting.holder;
          if (isObjectLike(on)) {
            this.#write(on, setting.key);
          }
          if (on !== target && isObjectLike(target)) {
            // Any setter may change what it's called on, if that's shared.
            this.#write(target, setting.key);
          }
        }
        return this.#arguments(host, args);
      });
      const forms = REMOVERS.has(host) ? this.#forms(given) : [given];
      const run = () => {
        let result: unknown;
        for (const form of forms) {
          result = Reflect.apply(host as AnyFunction, target, form);
        }
        return result;
      };
      // A reader runs the compartment's own as it is: what its own code
      // throws there (an inspector of its own) reaches it as it is.
      return this.#readers.has(host)
        ? this.wrap(this.#asIs(host, run))
        : this.#fromHost(() => this.wrap(run()));
    },
    construct: (shell, items, newTarget) => {
      const { host, wrapper } = this.#wrappedBy(shell);
      const args = listOf(items);
      if (this.#staticFunctions.has(host)) {
        // As `apply` runs it: on what it's given as the compartment
        // holds it (`new util._extend(shared, …)`).
        return this.#asIs(host, () =>
          Reflect.construct(
            host as new (
              ...args: unknown[]
            ) => object,
            args,
            // The wrapper, never the host function: what it makes is on
            // the prototype the compartment sees.
            newTarget as AnyFunction,
          ),
        );
      }
      return this.#fromHost(() => {
        // What a writer or a module's setter changes, with `new` too.
        this.#writes(host, args);
        const setting = this.#setters.get(host);
        if (
          setting !== undefined &&
          !isClassPrototype(setting.holder) &&
          !this.#intrinsics.has(setting.holder)
        ) {
          this.#write(setting.holder, setting.key);
        }
        const made = Reflect.construct(
          host as new (
            ...args: unknown[]
          ) => object,
          this.#arguments(host, args),
          (newTarget === wrapper
            ? host
            : this.unwrap(newTarget)) as AnyFunction,
        );
        if (newTarget !== wrapper && !this.#inheritsOnlyClasses(made)) {
          // Made with another's prototype, which may be shared: by a class
          // of the host's own on one of the compartment's, it's as fresh as
          // what `new` of that class makes. Not on a chain that has a module.
          this.#linked(made, Reflect.getPrototypeOf(made));
        }
        return this.wrap(made) as object;
      });
    },
    defineProperty: (shell, key, descriptor) => {
      const { fixedKeys, host } = this.#wrappedBy(shell);
      this.#write(host, key);
      const defined = this.#fromHost(() =>
        Reflect.defineProperty(
          host,
          key,
          this.#descriptor(descriptor, (value) => this.unwrap(value)),
        ),
      );
      if (defined && descriptor.configurable === false) {
        // The proxy's own, as a fixed member must be: on `shell`, never
        // the trap's target, which a direct caller picks.
        Reflect.defineProperty(shell, key, descriptor);
        fixedKeys.add(key);
      }
      return defined;
    },
    deleteProperty: (shell, key) => {
      const { host } = this.#wrappedBy(shell);
      this.#write(host, key);
      return this.#fromHost(() => Reflect.deleteProperty(host, key));
    },
    get: (shell, key, receiver) => {
      const { host, wrapper } = this.#wrappedBy(shell);
      // A subclass of the compartment's inherits this: its own `instanceof`
      // is the language's, by its own prototype.
      if (
        key === Symbol.hasInstance &&
        typeof host === "function" &&
        receiver === wrapper
      ) {
        return this.#instanceOf(host);
      }
      return this.#fromHost(() => {
        const value = Reflect.get(
          host,
          key,
          receiver === wrapper ? host : this.unwrap(receiver),
        );
        return key === Symbol.toStringTag && value === undefined
          ? kindOf(host)
          : this.#member(host, key, value);
      });
    },
    getOwnPropertyDescriptor: (shell, key) => {
      const { fixedKeys, host } = this.#wrappedBy(shell);
      const fixed = fixedKeys.has(key)
        ? Reflect.getOwnPropertyDescriptor(shell, key)
        : undefined;
      if (fixed !== undefined && "value" in fixed) {
        // A shell's own (a function's `prototype`, an array's `length`):
        // the host's, whatever the shell holds now.
        return {
          ...fixed,
          value: this.#member(host, key, Reflect.get(host, key)),
        };
      }
      const own = this.#fromHost(() =>
        Reflect.getOwnPropertyDescriptor(host, key),
      );
      if (typeof own?.set === "function") {
        this.#setters.set(own.set, { holder: host, key });
      }
      return own === undefined
        ? undefined
        : {
            ...this.#descriptor(own, (value) => this.#member(host, key, value)),
            configurable: true,
          };
    },
    getPrototypeOf: (shell) => {
      const { host } = this.#wrappedBy(shell);
      return this.#prototypeOf(host) as object | null;
    },
    has: (shell, key) => {
      const { host } = this.#wrappedBy(shell);
      return this.#fromHost(() => Reflect.has(host, key));
    },
    isExtensible: (shell) => {
      this.#wrappedBy(shell);
      return Reflect.isExtensible(shell);
    },
    ownKeys: (shell) => {
      const { fixedKeys, host } = this.#wrappedBy(shell);
      return withFixedKeys(
        this.#fromHost(() => Reflect.ownKeys(host)),
        fixedKeys,
      );
    },
    // An object the proxy stands for can't be fixed: its members are read
    // through the proxy.
    preventExtensions: () => false,
    set: (shell, key, value, receiver) => {
      const { host, wrapper } = this.#wrappedBy(shell);
      if (receiver !== wrapper) {
        // On an object whose prototype this is, or the one `Reflect.set`
        // names: that object's write.
        const target = this.unwrap(receiver);
        if (isObjectLike(target)) {
          this.#write(target, key);
        }
        // A setter of a module's or a class's own (`defaultMaxListeners`)
        // changes what it holds, whoever it's set on.
        const holder = setterHolder(host, key);
        if (holder !== undefined && !isClassPrototype(holder)) {
          this.#write(holder, key);
        }
        return this.#fromHost(() =>
          Reflect.set(host, key, this.unwrap(value), target),
        );
      }
      this.#write(host, key);
      if (key === "__proto__") {
        this.#linked(host, this.unwrap(value));
      }
      // A setter it inherits from a module or a class (one put on its
      // chain, `defaultMaxListeners`) changes what holds it.
      const holder = setterHolder(host, key);
      if (
        holder !== undefined &&
        holder !== host &&
        !isClassPrototype(holder)
      ) {
        this.#write(holder, key);
      }
      return this.#fromHost(() => Reflect.set(host, key, this.unwrap(value)));
    },
    setPrototypeOf: (shell, prototype) => {
      const { host } = this.#wrappedBy(shell);
      this.#write(host, "__proto__");
      const link = this.unwrap(prototype);
      this.#linked(host, link);
      return this.#fromHost(() =>
        Reflect.setPrototypeOf(host, link as object | null),
      );
    },
  });

  /**
   * A stand-in's shell's inspector, one for all: shows the compartment's
   * object the shell it is called on stands for.
   */
  readonly #showsOwn = (() => {
    // Called on the shell, past the proxy, or on the stand-in itself, as a
    // formatter that looks through proxies calls it.
    const ownShown = (shown: unknown): object => {
      const own = isObjectLike(shown)
        ? (this.#stoodIn.get(shown)?.own ?? this.#ownOf.get(shown))
        : undefined;
      // Only what a shell holds it for: a plain object's stand-in.
      if (
        own === undefined ||
        typeof own === "function" ||
        isError(own) ||
        types.isDate(own)
      ) {
        throw new TypeError(
          "sandbox: a stand-in's inspector shows only its stand-in",
        );
      }
      return own;
    };
    // A method: no `prototype`, which freezing would leave writable and
    // every stand-in's shell would share, and no `new`.
    const { showOwn } = {
      showOwn(
        this: unknown,
        depth: number,
        options: object,
        inspect: AnyFunction,
      ) {
        return inspect(ownShown(this), { ...options, depth });
      },
    };
    return addFrameless(Object.freeze(showOwn));
  })();

  /** Every stand-in's traps, one set for all, as `#wrapperTraps`. */
  readonly #standInTraps = fixedTraps<object>({
    apply: (shell, self, args) => {
      const { own } = this.#standInBy(shell);
      return this.#fromCompartment(() =>
        this.pass(
          Reflect.apply(
            own as AnyFunction,
            this.wrap(self),
            listOf(args).map((arg) => this.wrap(arg)),
          ),
        ),
      );
    },
    construct: (shell, args, newTarget) => {
      const { own, standIn } = this.#standInBy(shell);
      return this.#fromCompartment(
        () =>
          this.unwrap(
            Reflect.construct(
              own as new (
                ...args: unknown[]
              ) => object,
              listOf(args).map((arg) => this.wrap(arg)),
              (newTarget === standIn
                ? own
                : this.wrap(newTarget)) as AnyFunction,
            ),
          ) as object,
      );
    },
    defineProperty: (shell, key, descriptor) => {
      const { own } = this.#standInBy(shell);
      const defined = this.#fromCompartment(() =>
        Reflect.defineProperty(
          own,
          key,
          this.#descriptor(descriptor, (value) => this.wrap(value)),
        ),
      );
      if (defined && descriptor.configurable === false) {
        Reflect.defineProperty(shell, key, descriptor);
      }
      return defined;
    },
    deleteProperty: (shell, key) => {
      const { own } = this.#standInBy(shell);
      return this.#fromCompartment(() => Reflect.deleteProperty(own, key));
    },
    get: (shell, key, receiver) => {
      const { own, standIn } = this.#standInBy(shell);
      return this.#fromCompartment(() => {
        const value = Reflect.get(
          own,
          key,
          receiver === standIn ? own : this.wrap(receiver),
        );
        return key === Symbol.toStringTag && value === undefined
          ? kindOf(own)
          : this.pass(value, false);
      });
    },
    getOwnPropertyDescriptor: (shell, key) => {
      const { own } = this.#standInBy(shell);
      const fixed = Reflect.getOwnPropertyDescriptor(shell, key);
      if (fixed !== undefined && fixed.configurable === false) {
        return fixed.writable === true
          ? { ...fixed, value: this.unwrap(Reflect.get(own, key)) }
          : fixed;
      }
      const found = this.#fromCompartment(() =>
        Reflect.getOwnPropertyDescriptor(own, key),
      );
      return found === undefined
        ? undefined
        : {
            ...this.#descriptor(found, (value) => this.unwrap(value)),
            configurable: true,
          };
    },
    getPrototypeOf: (shell) => {
      const { own } = this.#standInBy(shell);
      return this.unwrap(Reflect.getPrototypeOf(own)) as object | null;
    },
    has: (shell, key) => {
      const { own } = this.#standInBy(shell);
      return this.#fromCompartment(() => Reflect.has(own, key));
    },
    isExtensible: (shell) => {
      this.#standInBy(shell);
      return Reflect.isExtensible(shell);
    },
    ownKeys: (shell) => {
      const { own } = this.#standInBy(shell);
      return withFixedKeys(
        this.#fromCompartment(() => Reflect.ownKeys(own)),
        fixedKeysOf(shell),
      );
    },
    preventExtensions: () => false,
    set: (shell, key, value, receiver) => {
      const { own, standIn } = this.#standInBy(shell);
      return this.#fromCompartment(() =>
        Reflect.set(
          own,
          key,
          this.wrap(value),
          receiver === standIn ? own : this.wrap(receiver),
        ),
      );
    },
    setPrototypeOf: (shell, prototype) => {
      const { own } = this.#standInBy(shell);
      return this.#fromCompartment(() =>
        Reflect.setPrototypeOf(own, this.wrap(prototype) as object | null),
      );
    },
  });

  constructor(intrinsics: WeakSet<object>, onWrite: OnWrite) {
    // As before lockdown, and as it leaves them: what it adds (`harden`, on
    // `Object`) and replaces (`Error.captureStackTrace`, the start
    // compartment's and the others').
    this.#staticFunctions = new Set([
      ...staticFunctionsOf(LANGUAGE),
      // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, imported above
      ...staticFunctionsOf(new Compartment().globalThis),
      Error.captureStackTrace,
    ]);
    this.#intrinsics = intrinsics;
    this.#onWrite = onWrite;
  }

  /**
   * `value`, a host object no compartment has a stand-in of: shared, so a
   * write to it or to what is read from it is checked, and named `name`.
   * Its members are shared too, before what a call makes can reach them
   * (a request's `agent`, the module's `globalAgent`).
   */
  shared(value: unknown, name: string): unknown {
    if (
      isObjectLike(value) &&
      !this.#shared.has(value) &&
      !this.#intrinsics.has(value) &&
      !this.#ownOf.has(value)
    ) {
      this.#shared.set(value, name);
      this.#shareMembers(value, name);
    }
    return this.wrap(value);
  }

  /**
   * Hands compartments `replacement` wherever they would get the host object
   * `host`, however they reach it: `fs`'s checked form for the real module a
   * stream holds.
   */
  replace(host: object, replacement: object) {
    this.#replacements.set(host, replacement);
  }

  /** Makes `value`, one of the sandbox's own that checks its own uses, held as it is by either side. */
  asItIs<T>(value: T): T {
    if (isObjectLike(value)) {
      this.#asItIs.add(value);
    }
    return value;
  }

  /**
   * Makes the host function `fn` run as the language's own functions do:
   * on what it's given as the compartment holds it (a host object's
   * wrapper), so what it writes, there or on what it reads off it
   * (`util.inherits` on `ctor.prototype`), reaches the checks. Only for one
   * that returns what it's given or nothing (`util._extend`).
   */
  asLanguage(fn: unknown) {
    this.#staticFunctions.add(fn);
    if (isObjectLike(fn)) {
      this.#hostRunsAsIs.add(fn);
    }
  }

  /**
   * Makes the host function `fn` one that only reads what it's given (what
   * formats a value): given the compartment's objects as they are, so it
   * reads them as they are, past a proxy, and its argument `options` as a
   * copy of their primitives.
   */
  reads(fn: unknown, options?: number) {
    if (isObjectLike(fn)) {
      this.#readers.set(fn, options);
    }
  }

  /**
   * Makes the host function `fn` one that writes to its argument `target`
   * (an index), or to the host object `target` finds from its arguments
   * (the module whose state it changes): on a shared host object, a write named `name`.
   */
  writes(
    fn: unknown,
    target: number | ((args: unknown[]) => unknown),
    name: string,
  ) {
    if (isObjectLike(fn)) {
      this.#writers.set(fn, {
        name,
        target:
          typeof target === "number"
            ? (args) => this.unwrap(args[target])
            : target,
      });
    }
  }

  /**
   * `promise`, one the host reports as rejected and not handled, as a
   * compartment's listener for that gets it: handled, so the compartment's
   * own promise of it isn't reported again.
   */
  rejected(promise: unknown): unknown {
    const host = this.fromEngine(promise);
    const own = this.wrap(host);
    if (isObjectLike(own) && isPromise(own)) {
      Reflect.apply(PROMISE_THEN, own, [undefined, () => undefined]);
    }
    // As the host holds it: the listener's stand-in gives the compartment
    // its own.
    return host;
  }

  /**
   * A value the engine hands the host for a compartment's listener (a
   * rejection's reason or promise), which either side may have made: as the
   * host holds it, if the membrane knows it; else a copy (an error of its
   * message, a promise rejected with one), so a compartment's own never
   * reaches it as a host value, nor a host value as it is.
   */
  fromEngine(value: unknown): unknown {
    if (
      !isObjectLike(value) ||
      this.#ownOf.has(value) ||
      this.#wrappers.has(value) ||
      this.#isAsItIs(value)
    ) {
      return value;
    }
    const known =
      this.#hostOf.get(value) ??
      this.#standIns.get(value) ??
      this.#ownPromises.get(value);
    if (known !== undefined) {
      return known;
    } else if (isPromise(value)) {
      const copy = new Promise((_resolve, reject) => {
        reject(new Error("a rejected promise of another's"));
      });
      Reflect.apply(PROMISE_THEN, copy, [undefined, () => undefined]);
      return copy;
    }
    return copyOfError(value as { message?: unknown });
  }

  /** A host value, as a compartment gets it. */
  wrap(value: unknown): unknown {
    if (!isObjectLike(value)) {
      return value;
    }
    const replacement = this.#replacements.get(value);
    if (replacement !== undefined) {
      return this.wrap(replacement);
    }
    const own = this.#ownOf.get(value);
    if (own !== undefined) {
      return own;
    } else if (this.#hostOf.has(value) || this.#isAsItIs(value)) {
      return value;
    }
    const known = this.#wrappers.get(value);
    if (known !== undefined) {
      return known;
    } else if (isPromise(value)) {
      return this.#promise(value);
    }
    const wrapper = this.#viewFor(value) ?? this.#wrapper(value);
    this.#wrappers.set(value, wrapper);
    this.#hostOf.set(wrapper, value);
    return wrapper;
  }

  /**
   * A compartment's value that the host takes in, as an argument or a
   * result: its arrays copied, and its plain objects too if `objects` (for
   * native code, which reads either without a proxy's traps: an array's
   * items for `util.styleText`'s formats, a bundler's options and its
   * plugins' results), anything else as `unwrap` gives it. Bun's own
   * JavaScript (an `EventEmitter`'s `emit`) gets a plain object as a
   * stand-in, so what it hands back is the same object.
   */
  pass(value: unknown, objects = true): unknown {
    return isCopyable(value, objects)
      ? this.#copy(value, objects)
      : this.unwrap(value);
  }

  /** Each host function's arguments, as `pass` gives them: plain objects copied for native code alone. */
  #arguments(fn: object, given: ArrayLike<unknown>): unknown[] {
    const args = listOf(given);
    if (this.#readers.has(fn)) {
      const options = this.#readers.get(fn);
      // The compartment's own as they are; a host object's as it is, but
      // its options, which the reader hands an object's own inspector.
      return args.map((arg, index) =>
        index === options && isObjectLike(arg)
          ? this.#options(arg)
          : isObjectLike(arg)
            ? (this.#hostOf.get(arg) ?? arg)
            : arg,
      );
    }
    const native = isNative(fn);
    return args.map((arg, index) =>
      index === 0 && CLONERS.has(fn)
        ? this.#cloned(arg)
        : this.pass(arg, native),
    );
  }

  /**
   * A host copy of the compartment's clone leaf `value` (`isCloneLeaf`) but
   * a `SharedArrayBuffer`, made by hand with the language's own: only what
   * reads the package's (an error's members, a pattern's `Symbol.match`)
   * runs as the package's own, so what the host throws stays the host's. A
   * boxed symbol, which no clone takes, as its stand-in, for the cloner to
   * refuse. A `Buffer` stays a `Buffer`.
   */
  #leafCopy(value: object): unknown {
    if (types.isDate(value)) {
      return new Date(Reflect.apply(timeOf, value, []) as number);
    } else if (types.isRegExp(value)) {
      return this.#ownRead(() => copyOfPattern(value));
    } else if (types.isNativeError(value)) {
      const copy = this.#ownRead(() => copyOfError(value));
      const stack = this.#ownRead(() => Reflect.get(value, "stack"));
      if (typeof stack === "string") {
        Reflect.defineProperty(copy, "stack", {
          configurable: true,
          value: stack,
          writable: true,
        });
      }
      return copy;
    } else if (types.isSymbolObject(value)) {
      return this.unwrap(value);
    } else if (types.isBoxedPrimitive(value)) {
      return Object(boxedValue(value));
    } else if (isDataView(value)) {
      const [buffer, offset, length] = VIEW_GETTERS.dataView.map((getter) =>
        Reflect.apply(getter, value, []),
      ) as [ArrayBuffer, number, number];
      return new DataView(
        new Uint8Array(new Uint8Array(buffer, offset, length)).buffer,
      );
    } else if (isView(value)) {
      const bytes = new Uint8Array(value as Uint8Array);
      if (Buffer.isBuffer(value)) {
        return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      }
      const kind = TYPED_ARRAYS.get(
        Reflect.apply(VIEW_GETTERS.kind, value, []) as string,
      );
      return kind === undefined
        ? this.unwrap(value)
        : Reflect.construct(kind, [value]);
    }
    return new Uint8Array(new Uint8Array(value as ArrayBuffer)).buffer;
  }

  /**
   * `value` as a structured clone reads it, for a host function that clones
   * it (`clonesArguments`): its arrays, maps, sets and other objects made
   * again of what each holds, their own enumerable members as a clone reads
   * them, and a wrapper or stand-in in it as what it stands for. Dates,
   * patterns, buffers, errors and boxed primitives are passed as they are.
   * A compartment's function or proxy, and its object with a `toJSON`, reach
   * it as anywhere (stand-ins): a clone refuses them, as in plain Bun, and a
   * JSON channel calls them on wrappers, never on the copy's host values.
   */
  #cloned(
    value: unknown,
    seen = new Map<object, unknown>(),
    inHost = false,
  ): unknown {
    if (!isObjectLike(value)) {
      return value;
    }
    const own = this.#ownOf.get(value) as object | undefined;
    const host = this.#hostOf.get(value) as object | undefined;
    const raw: object = own ?? host ?? value;
    // Inside a host object, what isn't a stand-in is the host's own.
    const ofHost = own === undefined && (host !== undefined || inHost);
    if (seen.has(raw)) {
      return seen.get(raw);
    } else if (typeof raw === "function" || isProxy(raw)) {
      // What the host can call (a serializer calls `toJSON`, a proxy's
      // traps): a compartment's as its stand-in, as the host gets it
      // anywhere, so it runs on wrappers, never on the copy's host values.
      return ofHost ? raw : this.unwrap(raw);
    } else if (isCloneLeaf(raw)) {
      // A compartment's as a host copy: the cloner reads it (an error's
      // getters, an own `toJSON`) with no stand-in between.
      if (ofHost) {
        return raw;
      } else if (types.isSharedArrayBuffer(raw)) {
        // Shared as it is with nothing of its own to read, or a stand-in.
        return Reflect.ownKeys(raw).length === 0 ? raw : this.unwrap(raw);
      }
      return this.#leafCopy(raw);
    } else if (
      !ofHost &&
      !Array.isArray(raw) &&
      !types.isMap(raw) &&
      !types.isSet(raw) &&
      typeof this.#ownRead(() => Reflect.get(raw, "toJSON")) === "function"
    ) {
      // A JSON channel serializes it by its own `toJSON` (a structured
      // clone, which ignores that, refuses it): as the host gets it anywhere.
      return this.unwrap(raw);
    } else if (Array.isArray(raw)) {
      const copy: unknown[] = [];
      seen.set(raw, copy);
      const read = <T>(run: () => T) => (ofHost ? run() : this.#ownRead(run));
      // An index loop: a package's array can replace its own iterator.
      for (let index = 0; index < read(() => raw.length); index += 1) {
        copy.push(
          this.#cloned(
            read(() => raw[index]),
            seen,
            ofHost,
          ),
        );
      }
      return copy;
    } else if (types.isMap(raw)) {
      const copy = new Map<unknown, unknown>();
      seen.set(raw, copy);
      for (const [key, item] of Reflect.apply(mapEntries, raw, []) as Iterable<
        [unknown, unknown]
      >) {
        copy.set(
          this.#cloned(key, seen, ofHost),
          this.#cloned(item, seen, ofHost),
        );
      }
      return copy;
    } else if (types.isSet(raw)) {
      const copy = new Set<unknown>();
      seen.set(raw, copy);
      for (const item of Reflect.apply(
        setValues,
        raw,
        [],
      ) as Iterable<unknown>) {
        copy.add(this.#cloned(item, seen, ofHost));
      }
      return copy;
    }
    const copy: Record<string, unknown> = {};
    seen.set(raw, copy);
    // Made before its members, which can hold it.
    const entries = ofHost
      ? Object.entries(raw)
      : this.#ownRead(() => Object.entries(raw));
    for (const [key, item] of entries) {
      defineOnCopy(copy, key, {
        configurable: true,
        enumerable: true,
        value: this.#cloned(item, seen, ofHost),
        writable: true,
      });
    }
    return copy;
  }

  /**
   * A reader's options, `given`, as a new plain object of their primitive
   * members and the compartment's own functions (`stylize`), run on
   * primitives alone: never a host object, which the reader hands a
   * compartment's inspector as it is.
   */
  #options(given: object): object {
    const options: Record<string, unknown> = {};
    // The compartment's own object: its getters and traps are its code.
    for (const key of this.#ownRead(() => Reflect.ownKeys(given))) {
      const value: unknown = this.#ownRead(() => Reflect.get(given, key));
      if (
        typeof key === "string" &&
        (!isObjectLike(value) ||
          (typeof value === "function" && !this.#hostOf.has(value)))
      ) {
        // A function of the compartment's (`stylize`), as one that runs it
        // on its primitive arguments alone: the host calls it on what holds
        // the host's own (`util.inspect`'s state, the value it shows).
        // Run as whoever calls it, as native code does: bound or handed on,
        // as who bound or handed it.
        options[key] =
          typeof value === "function"
            ? addFrameless(
                Object.freeze((...given: unknown[]) => {
                  const styled: unknown = Reflect.apply(
                    value as AnyFunction,
                    undefined,
                    given.map((arg) => (isObjectLike(arg) ? undefined : arg)),
                  );
                  // Text, as a formatter takes it: never an object, which
                  // the compartment calling this itself would get back.
                  return isObjectLike(styled) ? undefined : styled;
                }),
              )
            : value;
      }
    }
    return options;
  }

  /** A copy of `value`, which `isCopyable` passed: its arrays, and plain objects if `objects`, copied; anything else in them as `unwrap` gives it. */
  #copy(value: unknown, objects: boolean): unknown {
    if (
      !isObjectLike(value) ||
      !isPlain(value) ||
      !(objects || Array.isArray(value))
    ) {
      return this.unwrap(value);
    } else if (Array.isArray(value)) {
      // By index, of what `isCopyable` read as data: never through the
      // array's own iterator, which is the package's code.
      const items = value as unknown[];
      const copy: unknown[] = [];
      // biome-ignore lint/style/useForOf: for...of would run the array's own iterator.
      for (let index = 0; index < items.length; index += 1) {
        copy.push(this.#copy(items[index], objects));
      }
      return copy;
    }
    const copy = Object.create(Reflect.getPrototypeOf(value)) as object;
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
      defineOnCopy(copy, key, {
        ...descriptor,
        value: this.#copy(descriptor?.value, objects),
      });
    }
    return copy;
  }

  /** A compartment's value, as the host gets it. */
  unwrap(value: unknown): unknown {
    if (!isObjectLike(value)) {
      return value;
    }
    const host = this.#hostOf.get(value);
    if (host !== undefined) {
      // A language function read from a host object: as the host holds the
      // compartment's own, a stand-in, so what the host calls it with
      // reaches the checks.
      if (this.#methods.has(host)) {
        return this.#handed(host);
      } else if (
        this.#writers.has(host) ||
        this.#setters.has(host) ||
        this.#staticFunctions.has(host)
      ) {
        // A host function whose writes the wrapper checks (`util._extend`, a
        // setter), handed back (`setTimeout(util._extend, 0, …)`): as a
        // stand-in for the wrapper, run as the compartment handing it.
        const made = asCaller(this.#ownIntrinsic(value));
        this.#ownOf.set(made, value);
        return made;
      }
      return host;
    } else if (this.#ownOf.has(value) || this.#asItIs.has(value)) {
      return value;
    } else if (this.#intrinsics.has(value)) {
      return this.#handed(value);
    } else if (this.#isBareBuffer(value)) {
      return value;
    }
    const known = this.#standIns.get(value);
    if (known !== undefined) {
      return this.#asHander(value, known);
    } else if (isPromise(value)) {
      return this.#ownPromise(value);
    } else if (isPattern(value)) {
      // A new copy each time, of its value then.
      const copy = copyOfPattern(value);
      this.#ownOf.set(copy, value);
      return copy;
    }
    const standIn = this.#viewFor(value) ?? this.#standIn(value);
    this.#standIns.set(value, standIn);
    this.#ownOf.set(standIn, value);
    return this.#asHander(value, standIn);
  }

  /**
   * `args` once for each form the host was given of their listener:
   * the one stand-in, and the function each hander got of it (`asCaller`).
   */
  #forms(args: unknown[]): unknown[][] {
    // The listener, after the event's name: never the name itself.
    const index = 1;
    const own =
      typeof args[index] === "function"
        ? this.#ownOf.get(args[index] as object)
        : undefined;
    if (own === undefined) {
      return [args];
    }
    const base = this.#standIns.get(own) ?? this.#ownMethods.get(own);
    if (base === undefined) {
      return [args];
    }
    return [base, ...handedForms(base)].map((form) =>
      args.map((arg, at) => (at === index ? form : arg)),
    );
  }

  /**
   * A compartment function with no frame of its own (a proxy, a bound
   * function), as the host gets it: run as the compartment handing it, as
   * whoever calls it later isn't (`setTimeout(new Proxy(Reflect.set, {}), …)`).
   */
  #asHander(value: object, standIn: object): object {
    if (typeof value !== "function" || !isFrameless(value, isNative)) {
      return standIn;
    }
    const made = asCaller(standIn);
    this.#ownOf.set(made, value);
    return made;
  }

  /**
   * An intrinsic, as the host gets it from a compartment: a function (and
   * `Reflect` and `Atomics`, which hold the functions that write to what
   * they're given) as a stand-in, so what the host calls it with reaches
   * it wrapped, its writes checked (`setTimeout(Reflect.set, 0, …)`).
   */
  /**
   * The intrinsic `value` as the compartment handing it gives the host: a
   * function runs as that compartment, whoever calls it (`asCaller`).
   */
  #handed(value: object): object {
    const own = this.#ownIntrinsic(value);
    if (own === value) {
      return own;
    }
    const made = asCaller(own);
    this.#ownOf.set(made, value);
    return made;
  }

  #ownIntrinsic(value: object): object {
    // LANGUAGE's, not the globals: an Electron app's realm gets a Reflect of
    // its own (host-hand-offs.ts), and this runs in that realm.
    if (
      typeof value !== "function" &&
      value !== LANGUAGE.Reflect &&
      value !== LANGUAGE.Atomics
    ) {
      return value;
    }
    const known = this.#ownMethods.get(value);
    if (known !== undefined) {
      return known;
    }
    const standIn = this.#standIn(value);
    this.#ownMethods.set(value, standIn);
    this.#ownOf.set(standIn, value);
    return standIn;
  }

  /** What either side may hold as it is: an intrinsic, and the sandbox's own. */
  #isAsItIs(value: object): boolean {
    return (
      this.#intrinsics.has(value) ||
      this.#asItIs.has(value) ||
      this.#isBareBuffer(value)
    );
  }

  /**
   * An array buffer of the language's (`BINARY_PROTOTYPES`), with no member of its
   * own, which either side holds as it is: made unable to gain one, so it
   * holds bytes alone.
   */
  #isBareBuffer(value: object): boolean {
    return (
      isArrayBuffer(value) &&
      this.#isBinaryPrototype(Reflect.getPrototypeOf(value)) &&
      Reflect.ownKeys(value).length === 0 &&
      Reflect.preventExtensions(value)
    );
  }

  /** For either side's view of binary data of the language's or `Buffer`'s (`BINARY_PROTOTYPES`), a new view of its bytes. */
  #viewFor(value: object): object | undefined {
    return isView(value) &&
      this.#isBinaryPrototype(Reflect.getPrototypeOf(value))
      ? viewOf(value)
      : undefined;
  }

  /** Whether binary data with `prototype` crosses as bytes: see `BINARY_PROTOTYPES`. */
  #isBinaryPrototype(prototype: object | null): boolean {
    return BINARY_PROTOTYPES.has(prototype) && this.#isFrozenChain(prototype);
  }

  #isFrozenChain(prototype: object | null): boolean {
    if (prototype === null || this.#frozenChains.has(prototype)) {
      return true;
    } else if (
      Object.isFrozen(prototype) &&
      this.#isFrozenChain(Reflect.getPrototypeOf(prototype))
    ) {
      this.#frozenChains.add(prototype);
      return true;
    } else {
      return false;
    }
  }

  /**
   * A new promise of the language's, of what `promise` gives as `map` gives
   * it. Made by the language's own `then` on `promise`, whose result (one
   * its own `constructor` may make) is left alone: its handlers give it
   * nothing.
   */
  #mirror(promise: object, map: (value: unknown) => unknown): object {
    return new Promise((resolve, reject) => {
      try {
        Reflect.apply(PROMISE_THEN, promise, [
          (result: unknown) => {
            try {
              resolve(map(result));
            } catch (error) {
              reject(map(error));
            }
          },
          (error: unknown) => {
            reject(map(error));
          },
        ]);
      } catch (error) {
        reject(map(error));
      }
    });
  }

  /** A host promise, as the compartment's own promise of its wrapped result. */
  #promise(promise: object): unknown {
    const known = this.#promises.get(promise);
    if (known !== undefined) {
      return known;
    }
    const own = this.#mirror(promise, (value) => this.wrap(value));
    this.#promises.set(promise, own);
    this.#hostOf.set(own, promise);
    return own;
  }

  /** A compartment's promise, as the host's promise of its unwrapped result. */
  #ownPromise(promise: object): unknown {
    const known = this.#ownPromises.get(promise);
    if (known !== undefined) {
      return known;
    }
    const host = this.#mirror(promise, (value) => this.pass(value));
    this.#ownPromises.set(promise, host);
    this.#ownOf.set(host, promise);
    return host;
  }

  /**
   * Runs `run`, which reads a compartment's own object (its getters run):
   * what that code throws is kept as it is (see `#fromHost`).
   */
  #ownRead<T>(run: () => T): T {
    try {
      return run();
    } catch (error) {
      if (isObjectLike(error)) {
        this.#ownThrown.add(error);
      }
      throw error;
    }
  }

  /**
   * Runs `run`, with what it throws wrapped for the compartment, but what
   * the compartment's own code threw (`#ownRead`) as it is: a wrapper made
   * of its own value would hand that value to the host as the host's.
   */
  #fromHost<T>(run: () => T): T {
    try {
      return run();
    } catch (error) {
      if (isObjectLike(error) && this.#ownThrown.has(error)) {
        throw error;
      }
      throw this.wrap(error);
    }
  }

  /**
   * Runs `run`, which runs the compartment's own code as it is (a language
   * function on what it holds, a reader's inspector): what it throws, the
   * compartment's own or a language function's, as it is, never a wrapper
   * that would hand it back to the host as a host value. What a host
   * function that runs it (`util.inherits`, a reader) throws, which may be
   * the host's: a host object the compartment holds as its wrapper, and
   * any other object as a copy of its message.
   */
  #asIs<T>(host: object, run: () => T): T {
    try {
      return run();
    } catch (error) {
      if (!isObjectLike(error)) {
        throw error;
      } else if (this.#ownOf.has(error)) {
        // A stand-in the host threw back: the compartment's own.
        throw this.#ownOf.get(error);
      } else if (this.#wrappers.has(error)) {
        // A host object the compartment holds, back through a stand-in.
        throw this.#wrappers.get(error);
      } else if (this.#hostRunsAsIs.has(host) || this.#readers.has(host)) {
        throw copyOfError(error as { message?: unknown });
      }
      throw error;
    }
  }

  /** Runs `run`, with what it throws unwrapped for the host. */
  #fromCompartment<T>(run: () => T): T {
    try {
      return run();
    } catch (error) {
      throw this.unwrap(error);
    }
  }

  /** A write to `host`'s `key`: checked, if `host` is shared. */
  #write(host: object, key: Key) {
    const name = this.#shared.get(host);
    if (name !== undefined) {
      this.#onWrite(`${name}.${String(key)}`);
    }
  }

  /** A call of the host function `fn` with `args`, which writes to one of them if `fn` is a writer. */
  #writes(fn: object, args: unknown[]) {
    const writer = this.#writers.get(fn);
    const target = writer?.target(args);
    if (writer !== undefined && isObjectLike(target)) {
      this.#write(target, writer.name);
      // What it sets on `target` runs the setters of a module on its chain
      // (`defaultMaxListeners`), one host code put there (`util.promisify`).
      for (const link of chainOf(target)) {
        if (!isClassPrototype(link)) {
          this.#write(link, writer.name);
        }
      }
    }
  }

  /**
   * What is read from `host` by `key`: shared if `host` is, or if it is a
   * data member of one of `host`'s prototypes (`url.constructor`), which
   * every object of that kind shares.
   */
  #member(host: object, key: Key, value: unknown): unknown {
    if (value === Array && this.#intrinsics.has(value)) {
      // The one every compartment has as its own `Array`: what an array
      // method makes with it (`map`) is the compartment's, not a host array
      // that native code would find stand-ins in.
      return value;
    } else if (typeof value === "function" && this.#intrinsics.has(value)) {
      // As `Map.prototype.get`, which runs only on the host's map itself.
      return this.#method(value);
    } else if (
      key === "__proto__" &&
      value !== null &&
      value === Reflect.getPrototypeOf(host)
    ) {
      return this.#prototypeOf(host);
    }
    const name = this.#shared.get(host);
    if (name !== undefined) {
      return this.shared(value, `${name}.${String(key)}`);
    }
    const inherited = this.#inheritedName(host, key);
    return inherited === undefined
      ? this.wrap(value)
      : this.shared(value, classNameOf(value) ?? inherited);
  }

  /** What a report calls `host`'s `key`, if it is a data member of one of `host`'s prototypes. */
  #inheritedName(host: object, key: Key): string | undefined {
    try {
      if (Reflect.getOwnPropertyDescriptor(host, key) !== undefined) {
        return undefined;
      }
      for (
        let link = Reflect.getPrototypeOf(host);
        link !== null;
        link = Reflect.getPrototypeOf(link)
      ) {
        const descriptor = Reflect.getOwnPropertyDescriptor(link, key);
        if (descriptor !== undefined) {
          return "value" in descriptor
            ? `${this.#nameOfPrototype(link)}.${String(key)}`
            : undefined;
        }
      }
    } catch {
      // An object whose members can't be read so: none shared.
    }
    return undefined;
  }

  /**
   * Marks `host`, a class or a class's prototype (one whose `constructor`
   * has it as `prototype`), shared, however it was reached: every object of
   * that kind shares it.
   */
  #shareIfClass(host: object) {
    if (this.#shared.has(host)) {
      return;
    }
    const name = classNameOf(host);
    if (name !== undefined) {
      this.shared(host, name);
    }
  }

  /** Marks each object `value` holds as a member (no getter's) shared, as `value` is. */
  #shareMembers(value: object, name: string) {
    if (isProxy(value)) {
      // Its traps would run: its members are shared as they are read.
      return;
    }
    let keys: Key[];
    try {
      keys = Reflect.ownKeys(value);
    } catch {
      return;
    }
    if (keys.length > SHARE_LIMIT) {
      return;
    }
    for (const key of keys) {
      let member: unknown;
      try {
        const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
        member = descriptor?.value;
        if (typeof descriptor?.set === "function") {
          // Checked however it's found (`__lookupSetter__` on an object
          // that inherits it), not only through this object's wrapper.
          this.#setters.set(descriptor.set, { holder: value, key });
        }
      } catch {
        continue;
      }
      if (
        isObjectLike(member) &&
        !this.#shared.has(member) &&
        !this.#intrinsics.has(member) &&
        !this.#ownOf.has(member)
      ) {
        this.#shared.set(member, `${name}.${String(key)}`);
      }
    }
  }

  /** The intrinsic function `fn`, called on the host object a wrapper stands for. */
  #method(fn: object): object {
    const known = this.#methods.get(fn);
    if (known !== undefined) {
      return known;
    }
    const method = this.#wrapper(fn);
    this.#methods.set(fn, method);
    this.#hostOf.set(method, fn);
    return method;
  }

  /** What a report calls the prototype `prototype`. */
  #nameOfPrototype(prototype: object): string {
    const owner = constructorOf(prototype);
    return typeof owner === "function" &&
      ownValue(owner, "prototype") === prototype
      ? `${nameOf(owner)}.prototype`
      : (this.#shared.get(prototype) ?? "a host object's prototype");
  }

  /** `host`'s prototype: shared, as each host class's is. */
  #prototypeOf(host: object): unknown {
    const prototype = Reflect.getPrototypeOf(host);
    if (prototype === null) {
      return null;
    }
    const owner = constructorOf(prototype);
    const name =
      typeof owner === "function"
        ? `${nameOf(owner)}.prototype`
        : `${this.#shared.get(host) ?? "a host object"}.__proto__`;
    return this.shared(prototype, name);
  }

  /** `instanceof` for the wrapped host function `host`: whether its prototype is on the value's chain, either side's. */
  #instanceOf(host: object): AnyFunction {
    const known = this.#hasInstance.get(host);
    if (known !== undefined) {
      return known;
    }
    const check = (value: unknown) => {
      const prototype: unknown = Reflect.get(host, "prototype");
      if (!isObjectLike(value) || !isObjectLike(prototype)) {
        return false;
      }
      for (
        let link = Reflect.getPrototypeOf(value);
        link !== null;
        link = Reflect.getPrototypeOf(link)
      ) {
        if ((this.#hostOf.get(link) ?? link) === prototype) {
          return true;
        }
      }
      return false;
    };
    // Every compartment's: never a channel between them.
    addFrameless(Object.freeze(check));
    this.#hasInstance.set(host, check);
    return check;
  }

  /** Whether `value` is the wrapper of a host object other than a language function. */
  #isHostObject(value: unknown): boolean {
    const host = isObjectLike(value) ? this.#hostOf.get(value) : undefined;
    return host !== undefined && !this.#methods.has(host);
  }

  #wrapper(host: object): object {
    this.#shareIfClass(host);
    const shell = shellOf(host, () =>
      this.#member(host, "prototype", Reflect.get(host, "prototype")),
    );
    const wrapper: object = new Proxy(shell, this.#wrapperTraps);
    // The shell's members the membrane fixes, as a proxy must report the
    // fixed ones: never others on it, as a formatter showing the proxy
    // (`showProxy`) hands a compartment the shell, which it could change.
    this.#wrapped.set(shell, {
      fixedKeys: new Set(fixedKeysOf(shell)),
      host,
      wrapper,
    });
    return wrapper;
  }

  /**
   * The wrapper whose shell `shell` is: what a wrapper's trap acts on. Throws
   * for anything else, which only a direct call of a trap passes (a
   * formatter's `showProxy` hands the traps out).
   */
  #wrappedBy(shell: object): Wrapped {
    const wrapped = this.#wrapped.get(shell);
    if (wrapped === undefined) {
      throw new TypeError("sandbox: a wrapper's trap acts only on its shell");
    }
    return wrapped;
  }

  /** Whether all that is shared of what `host` inherits from is classes' prototypes. */
  #inheritsOnlyClasses(host: object): boolean {
    return chainOf(host).every(
      (each) => !this.#shared.has(each) || isClassPrototype(each),
    );
  }

  /**
   * Shares the host object `host` when `link`, its new prototype, is
   * shared: on a shared object's chain, what it does as the host's (a setter
   * it inherits, run as itself) reaches what is shared.
   */
  #linked(host: object, link: unknown) {
    const linked = isObjectLike(link) ? this.#shared.get(link) : undefined;
    if (linked !== undefined) {
      this.shared(host, `${linked}.[child]`);
    }
  }

  #standIn(own: object): object {
    // Its traps, if a proxy, are the compartment's own code.
    const shell = this.#ownRead(() =>
      shellOf(own, () => this.unwrap(Reflect.get(own, "prototype"))),
    );
    if (typeof own !== "function" && !isError(own) && !types.isDate(own)) {
      // What formats it past the proxy (the console, through a host object
      // that holds it) shows `own`, as formatting `own` itself does.
      Reflect.defineProperty(shell, INSPECT, {
        configurable: true,
        value: this.#showsOwn,
      });
    }
    const standIn: object = new Proxy(shell, this.#standInTraps);
    this.#stoodIn.set(shell, { own, standIn });
    return standIn;
  }

  /** The stand-in whose shell `shell` is, as `#wrappedBy` finds a wrapper. */
  #standInBy(shell: object): StoodIn {
    const stoodIn = this.#stoodIn.get(shell);
    if (stoodIn === undefined) {
      throw new TypeError("sandbox: a stand-in's trap acts only on its shell");
    }
    return stoodIn;
  }

  /** `descriptor`, its value or accessors passed through `pass`. */
  #descriptor(
    descriptor: PropertyDescriptor,
    pass: (value: unknown) => unknown,
  ): PropertyDescriptor {
    // Each field read once: `descriptor` may be a caller's own object.
    const plain = plainDescriptor(descriptor);
    const passed: PropertyDescriptor = { ...plain };
    if ("value" in plain) {
      passed.value = pass(plain.value);
    }
    if ("get" in plain) {
      passed.get = pass(plain.get) as () => unknown;
    }
    if ("set" in plain) {
      passed.set = pass(plain.set) as (value: unknown) => void;
    }
    return passed;
  }
}

/** The most members `#shareMembers` reads of one object. */
const SHARE_LIMIT = 1000;

/** Each sealed class's prototype, and the class (`sealClasses` replaces its `constructor`). */
const SEALED = new WeakMap<object, unknown>();

/** Notes that `prototype`'s `constructor` was sealed, standing for `of`. */
export const sealedPrototype = (prototype: object, of: unknown) => {
  SEALED.set(prototype, of);
};

/** The class whose prototype `prototype` is, as its own `constructor` or as sealed. */
const constructorOf = (prototype: object): unknown =>
  SEALED.has(prototype)
    ? SEALED.get(prototype)
    : ownValue(prototype, "constructor");

/** `value`'s own data member `key`, past any getter. */
const ownValue = (value: object, key: Key): unknown =>
  Reflect.getOwnPropertyDescriptor(value, key)?.value;

/** Whether `value` is a class's prototype (`URL.prototype`), whose setters change what they're called on. */
const isClassPrototype = (value: object): boolean =>
  classNameOf(value)?.endsWith(".prototype") === true &&
  typeof value !== "function";

/** What `host` inherits from: each object on its chain past itself. */
const chainOf = (host: object): object[] => {
  const chain: object[] = [];
  try {
    for (
      let link = Reflect.getPrototypeOf(host);
      link !== null;
      link = Reflect.getPrototypeOf(link)
    ) {
      chain.push(link);
    }
  } catch {
    // A chain whose links can't be read so: a proxy's.
  }
  return chain;
};

/** The object on `host`'s chain whose setter a set of `key` runs, if any. */
const setterHolder = (host: object, key: Key): object | undefined => {
  try {
    for (
      let link: object | null = host;
      link !== null;
      link = Reflect.getPrototypeOf(link)
    ) {
      const descriptor = Reflect.getOwnPropertyDescriptor(link, key);
      if (descriptor !== undefined) {
        return typeof descriptor.set === "function" ? link : undefined;
      }
    }
  } catch {
    // A chain whose members can't be read so: a proxy's.
  }
  return undefined;
};

/**
 * What a report calls `value`, if it is a class (`URL`) or a class's
 * prototype (`URL.prototype`): one whose `constructor` has it as
 * `prototype`.
 */
const classNameOf = (value: unknown): string | undefined => {
  try {
    if (typeof value === "function") {
      const prototype = ownValue(value, "prototype");
      return isObjectLike(prototype) && constructorOf(prototype) === value
        ? nameOf(value)
        : undefined;
    } else if (isObjectLike(value)) {
      const owner = constructorOf(value);
      return typeof owner === "function" &&
        ownValue(owner, "prototype") === value
        ? `${nameOf(owner)}.prototype`
        : undefined;
    }
  } catch {
    // One whose members can't be read so.
  }
  return undefined;
};

/** A function's name, as its own `name` gives it. */
const nameOf = (fn: object): string => {
  const name = ownValue(fn, "name");
  return typeof name === "string" && name !== "" ? name : "a host function";
};

/**
 * What a proxy for `value` stands on, which no one else holds: a function
 * for a function, so `typeof`, calls and `new` work, with a `prototype` as
 * `value` has (what `prototype` gives, if it is fixed); an array for an
 * array, so `Array.isArray` does; an error or a date with `value`'s message
 * and stack or time, so what formats one past the proxy (the console) shows
 * it; an object otherwise.
 */
const shellOf = (value: object, prototype: () => unknown): object => {
  if (typeof value === "function") {
    const own = Reflect.getOwnPropertyDescriptor(value, "prototype");
    if (own === undefined) {
      // A bound function has no `prototype`, and can be called with `new`.
      return function shell() {
        return undefined;
      }.bind(undefined);
    }
    const shell = function shell() {
      return undefined;
    };
    if (own.writable === false) {
      Reflect.defineProperty(shell, "prototype", {
        value: prototype(),
        writable: false,
      });
    }
    return shell;
  } else if (Array.isArray(value)) {
    return [];
  } else if (isError(value)) {
    const shell = new Error("an error the proxy stands for");
    for (const key of ["message", "name", "stack"]) {
      try {
        const member: unknown = Reflect.get(value, key);
        if (typeof member === "string") {
          Reflect.defineProperty(shell, key, {
            configurable: true,
            value: member,
            writable: true,
          });
        }
      } catch {
        // One it can't read: the shell's own.
      }
    }
    return shell;
  } else if (types.isDate(value)) {
    return new Date(Reflect.apply(timeOf, value, []) as number);
  } else {
    return {};
  }
};

/** The shell's fixed members (a function's `prototype`, an array's `length`). */
const fixedKeysOf = (shell: object): Key[] =>
  Reflect.ownKeys(shell).filter(
    (key) =>
      Reflect.getOwnPropertyDescriptor(shell, key)?.configurable === false,
  );

/** `keys`, with the shell's `fixed` ones. */
const withFixedKeys = (keys: Key[], fixed: Iterable<Key>): Key[] => [
  ...new Set([...keys, ...fixed]),
];
