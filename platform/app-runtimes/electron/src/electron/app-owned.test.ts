import { describe, expect, it } from "bun:test";

import { appOwned } from "./app-owned.ts";

// That the app can clone what this gives needs the sandbox:
// src/__integration__/main.test.ts checks it there.
describe(appOwned, () => {
  it("gives the app objects of its own, with each run of bytes still a Buffer", () => {
    const bytes = Buffer.from([1, 2]);
    const inner = { bytes, none: undefined };
    const sent = {
      at: new Date(5),
      error: new RangeError("too far"),
      floats: new Float64Array([1.5]),
      list: [1, bytes, inner],
      map: new Map<unknown, unknown>([
        [bytes, "key"],
        ["value", { bytes }],
        ["last", 1],
      ]),
      raw: new Uint8Array([3]).buffer,
      set: new Set<unknown>([bytes, [bytes], 2]),
    };

    const owned = appOwned(sent) as typeof sent;

    expect(owned).toStrictEqual(sent);
    expect(owned.list[2]).not.toBe(inner);
    expect(Buffer.isBuffer([...owned.map.keys()][0])).toBe(true);
    expect(Buffer.isBuffer([...owned.set][0])).toBe(true);
  });

  it("gives bytes on their own as a Buffer of just those bytes, none of the host's beside them", () => {
    // Node takes a small Buffer from a slab it shares with others.
    const owned = appOwned(Buffer.from("AQI=", "base64")) as Buffer;

    expect(owned).toStrictEqual(Buffer.from([1, 2]));
    expect(owned.buffer.byteLength).toBe(2);
  });

  it("keeps a member a page named __proto__ a member", () => {
    const sent = `{"__proto__":{"bytes":[1]}}`;

    expect(JSON.stringify(appOwned(JSON.parse(sent)))).toBe(sent);
  });
});
