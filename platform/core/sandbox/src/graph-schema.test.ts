import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { compileGraph } from "./compile-graph";
import { graphSchema } from "./graph";
import { graphZodSchema } from "./graph-schema";

/** A directory holding `files`, by their paths in it. */
const tree = async (files: Record<string, string>) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "sandbox-schema-")));
  await Promise.all(
    Object.entries(files).map(async ([path, text]) => {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }),
  );
  return root;
};

const uses = { files: { "src/main.ts": 1 } };

/** A graph with a module of each kind, and packages of each kind. */
const sample = async () => {
  const root = await tree({
    "app/node_modules/dep/data.json": `{"a": [1, "b"]}`,
    "app/node_modules/dep/index.js": `const data = require("./data.json"); module.exports = { data };`,
    "app/node_modules/dep/package.json": `{"name": "dep"}`,
    "app/package.json": JSON.stringify({
      name: "app",
      policy: {
        endpoints: {
          "https://example.com/": { kind: "fetch" },
          "https://example.org/": { files: uses.files, kind: "fetch" },
        },
        env: { HOME: uses },
        eval: { Function: uses },
        exposesHost: { process: uses },
        loadsCode: { import: uses },
        native: { addon: uses },
        network: uses,
        patchesShared: { Array: uses },
        programs: { git: uses },
        reflection: { Reflect: uses },
      },
      type: "module",
    }),
    "app/src/lazy.ts": `export const lazy = 1;`,
    "app/src/main.ts": `import { readFileSync } from "node:fs"; import { data } from "dep"; export const run = () => [readFileSync, data, import("./lazy"), import("absent")];`,
  });
  return JSON.parse(JSON.stringify(compileGraph(root, ["app/src/main.ts"])));
};

/** Every path to a value in `value`, as the keys leading to it. */
const pathsIn = (
  value: unknown,
  path: (string | number)[] = [],
): (string | number)[][] => {
  let own: [string | number, unknown][] = [];
  if (Array.isArray(value)) {
    own = value.map((each, index) => [index, each]);
  } else if (typeof value === "object" && value !== null) {
    own = Object.entries(value);
  }
  return [path, ...own.flatMap(([key, each]) => pathsIn(each, [...path, key]))];
};

/** `graph` with the value at `path` replaced by `by`, or removed. */
const changed = (
  graph: unknown,
  path: (string | number)[],
  by: unknown,
  remove: boolean,
): unknown => {
  const copy = structuredClone(graph);
  if (path.length === 0) {
    return by;
  }
  let at = copy as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) {
    at = at[key] as Record<string | number, unknown>;
  }
  const last = path.at(-1) as string | number;
  if (remove) {
    if (Array.isArray(at)) {
      at.splice(last as number, 1);
    } else {
      delete at[last];
    }
  } else {
    at[last] = by;
  }
  return copy;
};

const accepts = (parse: (value: unknown) => unknown, value: unknown) => {
  try {
    parse(value);
    return true;
  } catch {
    return false;
  }
};

describe("graphSchema", () => {
  it("accepts a compiled graph and answers it as it is", async () => {
    const graph = await sample();
    expect(graphSchema.parse(graph)).toBe(graph);
    expect(graphZodSchema.parse(graph)).toEqual(graph);
  });

  it("accepts and refuses each graph the build step's schema does", async () => {
    const graph = await sample();
    const kinds = new Set(
      Object.values(graph.modules).map(
        (each) => (each as { compiled: { kind: string } }).compiled.kind,
      ),
    );
    expect([...kinds].toSorted()).toEqual(["cjs", "esm", "json"]);
    const disagree: string[] = [];
    let refused = 0;
    for (const path of pathsIn(graph)) {
      for (const [by, remove] of [
        [undefined, true],
        [null, false],
        [1, false],
        [Number.NaN, false],
        ["x", false],
        [true, false],
        [[], false],
        [["x"], false],
        [[1], false],
        [{}, false],
        [{ x: 1 }, false],
        [{ files: {} }, false],
        [{ kind: "addon" }, false],
      ] as const) {
        const value = changed(graph, path, by, remove);
        const zod = accepts((each) => graphZodSchema.parse(each), value);
        if (!zod) {
          refused += 1;
        }
        if (accepts(graphSchema.parse, value) !== zod) {
          disagree.push(
            `${JSON.stringify(path)} ${remove ? "removed" : JSON.stringify(by)}: zod ${zod ? "accepts" : "refuses"}`,
          );
        }
      }
    }
    expect(refused).toBeGreaterThan(500);
    expect(disagree).toEqual([]);
  });
});
