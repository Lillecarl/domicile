import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { nodeImports } from "./node-imports";

let dist: string;

beforeEach(() => {
  dist = mkdtempSync(path.join(tmpdir(), "node-imports-"));
  mkdirSync(path.join(dist, "desktop"));
  for (const file of [
    "app.js",
    "app.d.ts",
    "desktop/index.js",
    "desktop/index.d.ts",
    "types.d.ts",
  ]) {
    writeFileSync(path.join(dist, file), "");
  }
});

afterEach(() => {
  rmSync(dist, { recursive: true });
});

const rewritten = (name: string, text: string): string =>
  nodeImports(path.join(dist, name), text);

describe(nodeImports, () => {
  it.each([
    ['import { app } from "./app";', 'import { app } from "./app.js";'],
    [
      'import {\n  app,\n} from "./app";',
      'import {\n  app,\n} from "./app.js";',
    ],
    ['export * from "./app";', 'export * from "./app.js";'],
    ['import "./app";', 'import "./app.js";'],
    ['const app = import("./app");', 'const app = import("./app.js");'],
    [
      'import { d } from "./desktop";',
      'import { d } from "./desktop/index.js";',
    ],
  ])("names the file %j reaches", (before, after) => {
    expect(rewritten("index.js", before)).toBe(after);
  });

  it("follows an import up a directory", () => {
    expect(rewritten("desktop/windows.js", 'import "../app";')).toBe(
      'import "../app.js";',
    );
  });

  // A module with only types has no .js, and TypeScript finds its .d.ts from
  // the .js name.
  it("names a declaration's import by its module", () => {
    expect(rewritten("index.d.ts", 'export type { T } from "./types";')).toBe(
      'export type { T } from "./types.js";',
    );
  });

  it("leaves packages, full names and comments alone", () => {
    const text = [
      'import { z } from "zod";',
      'import "./app.js";',
      '// import { gone } from "./gone";',
      ' * import { gone } from "./gone";',
      "const words = 'from \"./gone\"';",
    ].join("\n");

    expect(rewritten("index.js", text)).toBe(text);
  });

  it("refuses an import of a file the build did not write", () => {
    expect(() => rewritten("index.js", 'import "./gone";')).toThrow(
      `${path.join(dist, "index.js")} imports ./gone, which the build did not write`,
    );
    expect(() => rewritten("index.js", 'import { T } from "./types";')).toThrow(
      "which the build did not write",
    );
  });
});
