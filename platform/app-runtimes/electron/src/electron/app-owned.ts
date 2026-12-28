// What a page sent, as the app gets it. The host runs in the runtime sandbox
// and the app outside it, so an object the host makes reaches the app as a
// proxy, which `postMessage`, `structuredClone` and `v8.serialize` refuse.
// What the runtime's own `structuredClone` makes is the app's as it is: plain
// objects that hold nothing of the host's. See "Preload and IPC" in
// docs/architecture/ELECTRON-APPS.md.

/**
 * `sent`, data as fromWire reads it, as objects of the app's own, each run of
 * bytes a Buffer, as Electron's main process gets a page's.
 */
export const appOwned = (sent: unknown): unknown => {
  const holders = new Set<unknown>();
  noteBytes(sent, holders);
  return owned(sent, holders);
};

/**
 * Adds to `holders` each value in `sent` that is bytes or holds some, and
 * returns whether `sent` is one. By `instanceof`: the sandbox deep-copies a
 * container for each host function called on it, as node:util's types are.
 */
const noteBytes = (sent: unknown, holders: Set<unknown>): boolean => {
  const holds =
    sent instanceof Uint8Array ||
    // Each part, past the first that holds some.
    partsOf(sent).filter((part) => noteBytes(part, holders)).length > 0;
  if (holds) {
    holders.add(sent);
  }
  return holds;
};

/** What `sent` holds, if it's one of the containers a page can send. */
const partsOf = (sent: unknown): readonly unknown[] => {
  if (sent instanceof Map) {
    return [...sent].flat();
  } else if (sent instanceof Set) {
    return [...sent];
  } else {
    return isRecord(sent) ? Object.values(sent) : [];
  }
};

/**
 * `sent` as the app's own. A clone makes a Buffer a Uint8Array, so what holds
 * one, as `holders` says, is cloned without it and given a Buffer after.
 */
const owned = (sent: unknown, holders: ReadonlySet<unknown>): unknown => {
  if (!holders.has(sent)) {
    return structuredClone(sent);
  } else if (sent instanceof Uint8Array) {
    const { buffer, byteLength, byteOffset } = structuredClone(sent);
    return Buffer.from(buffer, byteOffset, byteLength);
  } else if (sent instanceof Map) {
    const made = structuredClone(new Map<unknown, unknown>());
    for (const [key, held] of sent) {
      made.set(owned(key, holders), owned(held, holders));
    }
    return made;
  } else if (sent instanceof Set) {
    const made = structuredClone(new Set<unknown>());
    for (const member of sent) {
      made.add(owned(member, holders));
    }
    return made;
  } else {
    return ownedRecord(sent as Record<string, unknown>, holders);
  }
};

/** An array or object that holds bytes, as the app's own, its members in order. */
const ownedRecord = (
  sent: Readonly<Record<string, unknown>>,
  holders: ReadonlySet<unknown>,
) => {
  const entries = Object.entries(sent);
  const rest = entries.map(([key, held]): [string, unknown] => [
    key,
    holders.has(held) ? undefined : held,
  ]);
  const record = structuredClone(
    Array.isArray(sent)
      ? rest.map(([, held]) => held)
      : Object.fromEntries(rest),
  ) as Record<string, unknown>;
  for (const [key, held] of entries) {
    if (holders.has(held)) {
      record[key] = owned(held, holders);
    }
  }
  return record;
};

/** Whether `value` is an array or an object whose members are all it holds. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !ArrayBuffer.isView(value) &&
  !(value instanceof ArrayBuffer) &&
  !(value instanceof Error);
