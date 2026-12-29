// IPC's values as the engine carries them between the app and its pages:
// JSON, with what Electron's structured clone carries and JSON doesn't as an
// object of one key. A Uint8Array is BYTES, holding its bytes in base64, since
// VS Code's IPC is nothing but bytes; every other kind is VALUE, holding its
// name and its parts. The engine's preload bootstrap (electron_preload.cc)
// does the same on the page's side.

import { types } from "node:util";

/** The one key of a run of bytes on the wire. */
const BYTES = "$domicileBytes";
/** The one key of any other value JSON lacks. */
export const VALUE = "$domicileValue";

/** `value` as it goes to a page, which gets each Buffer in it as a Uint8Array. */
export const toWire = (value: unknown): unknown =>
  JSON.parse(JSON.stringify([tagged(value)]))[0];

/** `values`, each as it goes to a page. */
export const allToWire = (values: readonly unknown[]): unknown[] =>
  values.map(toWire);

/**
 * `value` as a page sent it, each Uint8Array in it a Buffer, as Electron's
 * main process gets a page's bytes.
 */
export const fromWire = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(fromWire);
  } else if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    const [only] = entries;
    if (entries.length === 1 && only !== undefined) {
      const [key, held] = only;
      if (key === BYTES && typeof held === "string") {
        return ownBytes(held);
      } else if (key === VALUE && Array.isArray(held)) {
        const read = held.map(fromWire);
        try {
          return untagged(read);
        } catch {
          // No tag of ours: a page's own object that looks like one, which
          // must not stop the engine's other events. Its parts are read once
          // for both: again at each depth, a small one would take hours.
          return { [VALUE]: read };
        }
      }
    }
    return Object.fromEntries(
      entries.map(([key, each]) => [key, fromWire(each)]),
    );
  } else {
    return value;
  }
};

/**
 * The bytes `base64` holds, alone in their ArrayBuffer: an app may read them
 * from `buffer`, and a Buffer made from text shares its with others.
 */
const ownBytes = (base64: string) =>
  Buffer.from(new Uint8Array(Buffer.from(base64, "base64")).buffer);

/**
 * A port's message as it goes to a page: its data and the names of `ports`,
 * apart even when there are none, so data can't pass for names. Where the data
 * holds a port it holds `["port", its index]`, which only the pages' side
 * makes and reads.
 */
export const portMessageToWire = (
  data: unknown,
  ports: readonly string[],
): unknown => ({ [VALUE]: ["message", [toWire(data), ports]] });

/** `values`, each as a page sent it. */
export const allFromWire = (values: readonly unknown[]): unknown[] =>
  values.map(fromWire);

/** `value` with what JSON lacks tagged, ahead of JSON's own `toJSON`s. */
const tagged = (value: unknown): unknown => {
  switch (typeof value) {
    case "undefined": {
      return { [VALUE]: ["undefined"] };
    }
    case "bigint": {
      return { [VALUE]: ["bigint", String(value)] };
    }
    case "number": {
      return Number.isFinite(value)
        ? value
        : { [VALUE]: ["number", String(value)] };
    }
    case "object": {
      return value === null ? null : taggedObject(value);
    }
    default: {
      return value;
    }
  }
};

const taggedObject = (value: object): unknown => {
  // Node's checks, not instanceof or isView: the app's view of a resizable
  // buffer, as execa's output is, reaches the host as a proxy, which only a
  // check outside the sandbox sees through.
  if (types.isArrayBuffer(value)) {
    return {
      [VALUE]: ["buffer", { [BYTES]: Buffer.from(value).toString("base64") }],
    };
  } else if (types.isTypedArray(value) || types.isDataView(value)) {
    const bytes = {
      [BYTES]: Buffer.from(
        value.buffer,
        value.byteOffset,
        value.byteLength,
      ).toString("base64"),
    };
    const kind = value[Symbol.toStringTag];
    return kind === "Uint8Array" ? bytes : { [VALUE]: ["view", [kind, bytes]] };
  } else if (types.isRegExp(value)) {
    return { [VALUE]: ["regexp", [value.source, value.flags]] };
  } else if (Array.isArray(value)) {
    return value.map(tagged);
  } else if (types.isDate(value)) {
    return { [VALUE]: ["date", value.getTime()] };
  } else if (types.isMap(value)) {
    return { [VALUE]: ["map", [...value].map((entry) => entry.map(tagged))] };
  } else if (types.isSet(value)) {
    return { [VALUE]: ["set", [...value].map(tagged)] };
  } else if (types.isNativeError(value)) {
    const { message, name, stack } = value;
    return { [VALUE]: ["error", { message, name, stack }] };
  } else if ("toJSON" in value && typeof value.toJSON === "function") {
    return JSON.parse(JSON.stringify(value));
  } else {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, each]) => each !== undefined)
        .map(([key, each]) => [key, tagged(each)]),
    );
  }
};

/** The errors a structured clone keeps the kind of; any other is an Error. */
const errorOf = (name: string | undefined, message: string | undefined) => {
  switch (name) {
    case "EvalError": {
      return new EvalError(message);
    }
    case "RangeError": {
      return new RangeError(message);
    }
    case "ReferenceError": {
      return new ReferenceError(message);
    }
    case "SyntaxError": {
      return new SyntaxError(message);
    }
    case "TypeError": {
      return new TypeError(message);
    }
    case "URIError": {
      return new URIError(message);
    }
    default: {
      return new Error(message);
    }
  }
};

/**
 * The text a number was sent as. Nothing else is turned into text: a long
 * bigint inside a bigint would be converted again at each depth.
 */
const textOf = (parts: unknown): string => {
  if (typeof parts !== "string") {
    throw new Error("a page sent a number that isn't text");
  }
  return parts;
};

/** The bytes `read` holds, in an ArrayBuffer of their own. */
const bufferOf = (read: unknown): ArrayBuffer => {
  if (!Buffer.isBuffer(read)) {
    throw new Error("a page sent bytes that aren't base64");
  }
  return new Uint8Array(read).buffer;
};

/** `bytes` seen as `kind`: what a structured clone keeps, but Uint8Array. */
const viewOf = (kind: unknown, bytes: ArrayBuffer): ArrayBufferView => {
  switch (kind) {
    case "BigInt64Array": {
      return new BigInt64Array(bytes);
    }
    case "BigUint64Array": {
      return new BigUint64Array(bytes);
    }
    case "DataView": {
      return new DataView(bytes);
    }
    case "Float16Array": {
      return new globalThis.Float16Array(bytes);
    }
    case "Float32Array": {
      return new Float32Array(bytes);
    }
    case "Float64Array": {
      return new Float64Array(bytes);
    }
    case "Int16Array": {
      return new Int16Array(bytes);
    }
    case "Int32Array": {
      return new Int32Array(bytes);
    }
    case "Int8Array": {
      return new Int8Array(bytes);
    }
    case "Uint16Array": {
      return new Uint16Array(bytes);
    }
    case "Uint32Array": {
      return new Uint32Array(bytes);
    }
    case "Uint8ClampedArray": {
      return new Uint8ClampedArray(bytes);
    }
    default: {
      throw new Error(`a page sent bytes of a kind IPC lacks: ${String(kind)}`);
    }
  }
};

/** The value whose name and parts, already read, `held` is. */
const untagged = (held: readonly unknown[]): unknown => {
  const [kind, parts] = held;
  switch (kind) {
    case "undefined": {
      return undefined;
    }
    case "bigint": {
      return BigInt(textOf(parts));
    }
    case "number": {
      return Number(textOf(parts));
    }
    case "date": {
      return new Date(typeof parts === "number" ? parts : Number.NaN);
    }
    case "map": {
      return new Map(parts as [unknown, unknown][]);
    }
    case "set": {
      return new Set(parts as unknown[]);
    }
    case "buffer": {
      return bufferOf(parts);
    }
    case "view": {
      const [name, bytes] = parts as [unknown, unknown];
      return viewOf(name, bufferOf(bytes));
    }
    case "regexp": {
      const [source, flags] = parts as [string, string];
      return new RegExp(source, flags);
    }
    case "error": {
      const { message, name, stack } = parts as Record<string, string>;
      return Object.assign(errorOf(name, message), { stack });
    }
    default: {
      throw new Error(`a page sent a value of a kind IPC lacks: ${kind}`);
    }
  }
};
