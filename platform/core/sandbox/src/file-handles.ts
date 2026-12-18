// Guards `FileHandle`'s methods, which act on whatever descriptor a handle's
// own `kFd` names: a package could set that on a handle, or call a method on
// an object of its own, to close a descriptor a pin holds (files.ts).

import { isProxy } from "node:util/types";
import { badDescriptor, isPinned } from "./files.ts";

/**
 * The handles handed to packages, held until a guarded `close` or `kCloseSync`
 * unregisters Bun's finalizer: Bun closes a collected handle's descriptor by
 * its number, which a package could have closed itself and a pin taken since.
 */
const held = new Set<object>();

/** Each held handle's own descriptor, as Bun opened it. */
const opened = new WeakMap<object, unknown>();

/** Whether {@link guardHandles} has guarded `FileHandle`'s prototype (one for all handles). */
let guarded = false;

/**
 * Makes each method of `handle`'s prototype (a `FileHandle` from
 * `fs.promises.open`) refuse a `this` whose descriptor is a pin's, or which
 * could name the check one and the method another. Done before the first
 * handle reaches a package, which reaches the prototype only through one.
 */
export const guardHandles = (handle: unknown): void => {
  if (typeof handle !== "object" || handle === null) {
    return;
  }
  held.add(handle);
  const own = Object.getOwnPropertySymbols(handle).find(
    (key) => key.description === "kFd",
  );
  if (own !== undefined) {
    opened.set(handle, Reflect.getOwnPropertyDescriptor(handle, own)?.value);
  }
  if (guarded) {
    return;
  }
  const prototype = Reflect.getPrototypeOf(handle);
  if (prototype === null) {
    throw new Error("sandbox: a FileHandle with no prototype: can't guard it");
  }
  const kFd = Object.getOwnPropertySymbols(handle).find(
    (key) => key.description === "kFd",
  );
  if (kFd === undefined) {
    throw new Error("sandbox: a FileHandle with no kFd: can't guard it");
  }
  const kClosePromise = Object.getOwnPropertySymbols(handle).find(
    (key) => key.description === "kClosePromise",
  );
  if (kClosePromise === undefined) {
    throw new Error(
      "sandbox: a FileHandle with no kClosePromise: can't guard it",
    );
  }
  // Its class registers Bun's finalizer for whatever descriptor it's given,
  // a handle no package should make (nor a subclass's).
  const sealed = Reflect.defineProperty(prototype, "constructor", {
    configurable: false,
    value: () => {
      throw new Error("sandbox: a package can't make a FileHandle");
    },
    writable: false,
  });
  if (!sealed) {
    throw new Error(
      "sandbox: can't seal FileHandle's constructor: its prototype is locked",
    );
  }
  for (const key of Reflect.ownKeys(prototype)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(prototype, key);
    const method: unknown = descriptor?.value;
    if (key === "constructor" || typeof method !== "function") {
      continue;
    }
    // It sets the handle's descriptor from its argument, and has Bun close
    // that number once the handle is collected: the host's own, for a
    // handle sent between threads.
    const deserializes =
      typeof key === "symbol" && key.description === "kDeserialize";
    const closes = key === "close";
    const closesSync =
      typeof key === "symbol" && key.description === "kCloseSync";
    const replaced = Reflect.defineProperty(prototype, key, {
      ...descriptor,
      value: new Proxy(method, {
        apply: (target, subject, args) => {
          if (deserializes) {
            throw new Error(
              "sandbox: a FileHandle can't take another descriptor",
            );
          }
          const before = refuseUnlessOwn(subject, kFd);
          const unregisters =
            closes && willUnregister(subject, kClosePromise, before);
          const result: unknown = Reflect.apply(target, subject, args);
          if (unregisters || (closesSync && isOpened(subject, before))) {
            held.delete(subject as object);
          }
          return result;
        },
      }),
    });
    if (!replaced) {
      throw new Error(
        `sandbox: can't guard FileHandle's ${String(key)}: its prototype is locked`,
      );
    }
  }
  guarded = true;
};

/**
 * Whether `subject`'s descriptor (`before`, checked an own plain value) is
 * the one Bun opened it with, still open.
 */
const isOpened = (subject: unknown, before: unknown): boolean =>
  typeof subject === "object" &&
  subject !== null &&
  before !== -1 &&
  before === opened.get(subject);

/**
 * Whether `close` on `subject` unregisters Bun's finalizer before any other
 * code runs: it does when the descriptor is open and no close is pending, read
 * here from own plain values as Bun reads them. Only that lets a handle go:
 * `kUnref`, `kTransfer` and a pending close end with -1 and the finalizer
 * still registered, or a package sets -1 itself.
 */
const willUnregister = (
  subject: unknown,
  kClosePromise: symbol,
  before: unknown,
): boolean => {
  if (!isOpened(subject, before)) {
    return false;
  }
  const pending = Reflect.getOwnPropertyDescriptor(
    subject as object,
    kClosePromise,
  );
  return pending !== undefined && "value" in pending && !pending.value;
};

/**
 * Throws EBADF unless `subject`'s descriptor is an own plain value (no proxy
 * or getter could answer the method another) that no pin holds; else gives
 * that descriptor.
 */
const refuseUnlessOwn = (subject: unknown, kFd: symbol): unknown => {
  if (typeof subject !== "object" || subject === null) {
    return undefined;
  }
  const descriptor = isProxy(subject)
    ? undefined
    : Reflect.getOwnPropertyDescriptor(subject, kFd);
  if (
    descriptor === undefined ||
    !("value" in descriptor) ||
    isPinned(descriptor.value)
  ) {
    throw badDescriptor();
  }
  return descriptor.value;
};
