import { describe, expect, it } from "bun:test";

import { allowsOf, CODE_LISTS } from "./grants";

describe("allowsOf", () => {
  const own = allowsOf(
    {
      dependency: false,
      grants: {
        endpoints: {
          "https://api.example.com/{}/items": { kind: "fetched" },
          "https://docs.example.com/": { kind: "opened" },
        },
        env: {
          "{}": { files: { "src/b.ts": 1 } },
          HOME: { files: { "src/a.ts": 1 } },
        },
        eval: { "new Function(x)": { files: { "src/b.ts": 1 } } },
        network: { files: { "src/a.ts": 2 } },
        programs: { git: { files: { "src/a.ts": 1 } } },
      },
    },
    "src/a.ts",
  );

  it("allows a file only what an entry lists it for", () => {
    expect(own({ kind: "env", name: "HOME" })).toBe(true);
    expect(own({ kind: "env", name: "USER" })).toBe(false);
    expect(own({ kind: "programs", name: "git" })).toBe(true);
    expect(own({ kind: "programs", name: "curl" })).toBe(false);
    expect(own({ kind: "eval", name: "Function" })).toBe(false);
  });

  it("lets a code list's file make only that list's uses", () => {
    for (const key of CODE_LISTS) {
      const allows = allowsOf(
        {
          dependency: false,
          grants: { [key]: { x: { files: { "src/c.ts": 1 } } } },
        },
        "src/c.ts",
      );
      for (const kind of CODE_LISTS) {
        expect(allows({ kind, name: "x" })).toBe(kind === key);
      }
    }
  });

  it("lets a dependency granted `eval` make every code list's uses", () => {
    const allows = allowsOf(
      {
        dependency: true,
        grants: { env: [], eval: true, network: false, programs: [] },
        name: "dep",
      },
      "index.js",
    );
    for (const kind of CODE_LISTS) {
      expect(allows({ kind, name: "x" })).toBe(true);
    }
  });

  it("allows a `{}` entry's file any name", () => {
    const other = allowsOf(
      {
        dependency: false,
        grants: { env: { "{}": { files: { "src/b.ts": 1 } } } },
      },
      "src/b.ts",
    );
    expect(other({ kind: "env", name: "ANYTHING" })).toBe(true);
  });

  it("reaches only this machine and the fetched endpoints, with the network", () => {
    expect(
      own({ kind: "endpoint", name: "https://api.example.com/v1/items?q=1" }),
    ).toBe(true);
    expect(own({ kind: "endpoint", name: "https://docs.example.com/" })).toBe(
      false,
    );
    expect(own({ kind: "endpoint", name: "https://evil.example/" })).toBe(
      false,
    );
    expect(own({ kind: "endpoint", name: "http://127.0.0.1:8080/x" })).toBe(
      true,
    );
    expect(own({ kind: "endpoint", name: "http://localhost/x" })).toBe(true);
    // The host is after the user-info.
    expect(
      own({ kind: "endpoint", name: "http://192.0.2.2:80@localhost/x" }),
    ).toBe(false);
  });

  it("allows a dependency what its grants name, and no address but this machine's", () => {
    const dependency = allowsOf(
      {
        dependency: true,
        grants: { env: ["CI"], eval: false, network: true, programs: [] },
        name: "dep",
      },
      "index.js",
    );
    expect(dependency({ kind: "env", name: "CI" })).toBe(true);
    expect(dependency({ kind: "env", name: "HOME" })).toBe(false);
    expect(dependency({ kind: "network", name: "node:net.connect" })).toBe(
      true,
    );
    expect(dependency({ kind: "endpoint", name: "https://example.com/" })).toBe(
      false,
    );
    expect(dependency({ kind: "eval", name: "Function" })).toBe(false);
  });
});
