import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { nodeExecutable } from "@domicile-desktop/sandbox/sandboxed-env";
import { allFromWire, allToWire, fromWire, toWire } from "./wire-values.ts";

describe(toWire, () => {
  it("carries what JSON carries as JSON does", () => {
    expect(toWire({ a: [1, null], b: "c", d: undefined })).toEqual({
      a: [1, null],
      b: "c",
    });
  });

  it("tags what a structured clone carries and JSON doesn't", () => {
    const error = new TypeError("no");
    expect(
      toWire([
        undefined,
        new Date(5),
        new Map([["a", new Date(6)]]),
        new Set([1]),
        Number.NaN,
        12n,
        error,
      ]),
    ).toEqual([
      { $domicileValue: ["undefined"] },
      { $domicileValue: ["date", 5] },
      { $domicileValue: ["map", [["a", { $domicileValue: ["date", 6] }]]] },
      { $domicileValue: ["set", [1]] },
      { $domicileValue: ["number", "NaN"] },
      { $domicileValue: ["bigint", "12"] },
      {
        $domicileValue: [
          "error",
          { message: "no", name: "TypeError", stack: error.stack },
        ],
      },
    ]);
  });

  it("carries every kind of bytes as base64, naming what isn't a Uint8Array", () => {
    const backing = new Uint8Array([9, 1, 2, 255, 9]).buffer;
    const bytes = { $domicileBytes: "AQL/" };

    expect(
      toWire([
        Buffer.from([1, 2, 255]),
        new Uint8Array(backing, 1, 3),
        new DataView(backing, 1, 3),
        new Int8Array(backing, 1, 3),
        backing.slice(1, 4),
      ]),
    ).toEqual([
      bytes,
      bytes,
      { $domicileValue: ["view", ["DataView", bytes]] },
      { $domicileValue: ["view", ["Int8Array", bytes]] },
      { $domicileValue: ["buffer", bytes] },
    ]);
  });
});

describe(fromWire, () => {
  it("gives a page's bytes back as Buffers, wherever they are", () => {
    const got = fromWire({ deep: [{ $domicileBytes: "AQL/" }], n: 1 });

    expect(got).toEqual({ deep: [Buffer.from([1, 2, 255])], n: 1 });
    expect(Buffer.isBuffer((got as { deep: unknown[] }).deep[0])).toBe(true);
  });

  it("leaves an object with more than the one key as it is", () => {
    expect(fromWire({ $domicileBytes: "AQL/", other: 1 })).toEqual({
      $domicileBytes: "AQL/",
      other: 1,
    });
  });

  it("round-trips what a structured clone carries", () => {
    const values = [
      undefined,
      new Date(5),
      new Map<unknown, unknown>([["a", new Set([new Date(6)])]]),
      Number.NEGATIVE_INFINITY,
      12n,
      { deep: [undefined, new Uint8Array([1])] },
    ];

    expect(allFromWire(allToWire(values))).toEqual([
      ...values.slice(0, -1),
      { deep: [undefined, Buffer.from([1])] },
    ]);
  });

  it("round-trips each kind of bytes and a regular expression", () => {
    const values = [
      new Float32Array([1.5, -2]),
      new BigInt64Array([-5n]),
      new Uint8ClampedArray([7]),
      new Uint16Array([1, 256]).buffer,
      /no+pe/giu,
    ];

    const got = allFromWire(allToWire(values));

    expect(got).toEqual(values);
    const view = fromWire(toWire(new DataView(new ArrayBuffer(4), 1, 2)));
    expect(view).toEqual(new DataView(new ArrayBuffer(2)));
  });

  it("gives an invalid Date back as one", () => {
    const got = fromWire(toWire(new Date(Number.NaN)));

    expect((got as Date).getTime()).toBeNaN();
  });

  it("gives an error back as an error of its kind", () => {
    const error = new RangeError("too far");
    const got = fromWire(toWire(error));

    expect(got instanceof RangeError).toBe(true);
    expect(got).toMatchObject({
      message: "too far",
      name: "RangeError",
      stack: error.stack,
    });
  });

  it("gives a page's own object that looks like a tag as it is", () => {
    const values = [
      { $domicileValue: ["x"] },
      { $domicileValue: ["map", 5] },
      { $domicileValue: ["error"] },
      { $domicileValue: ["bigint", "q"] },
      { $domicileValue: ["bigint", 5] },
      { $domicileValue: ["toString", {}] },
      { $domicileValue: ["buffer", 5] },
      { $domicileValue: ["view", ["Function", "code"]] },
      { $domicileValue: ["regexp", ["("]] },
    ];

    expect(allFromWire(values)).toEqual(values);
  });

  it("reads what looks like tags inside each other once", () => {
    let value: unknown = {};
    for (let depth = 0; depth < 60; depth++) {
      value = { $domicileValue: ["map", [value, 5]] };
    }

    expect(fromWire(value)).toEqual(value);
  });

  it("gives a page's bytes an ArrayBuffer of their own, as Electron does", async () => {
    const node = Bun.spawn(
      [nodeExecutable(), join(import.meta.dir, "wire-values-bytes.fixture.ts")],
      { stdout: "pipe" },
    );

    expect(await new Response(node.stdout).json()).toEqual([
      [0, 3],
      [0, 9000],
    ]);
  });

  it("round-trips VS Code's IPC message, a Uint8Array", () => {
    const message = new Uint8Array([0, 1, 2, 3, 250]);

    expect(allFromWire(toWire([message]) as unknown[])).toEqual([
      Buffer.from(message),
    ]);
  });
});
