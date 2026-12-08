import { describe, expect, test } from "bun:test";

import type { File, Shipping } from "./reach";
import { exportGroups, packs, resolve, stringsOf, unreached } from "./reach";

const shipping = (overrides: Partial<Shipping> = {}): Shipping => ({
  directory: "platform/kit",
  manifest: { exports: { ".": "./src/index.ts" } },
  namedOutside: [],
  next: false,
  ...overrides,
});

const file = (path: string, text = ""): File => ({ path, text });

describe("stringsOf", () => {
  test("reads imports, literals and template text, not comments", () => {
    expect(
      stringsOf(
        "a.ts",
        `
        // "./commented"
        import "./imported";
        const spawned = join(dir, "child.ts");
        const shown = \`./templated\`;
      `,
      ),
    ).toEqual(["./imported", "child.ts", "./templated"]);
  });
});

describe("resolve", () => {
  const files = new Set(["src/a.ts", "src/b/index.tsx", "src/c.ts"]);

  test("finds a name with or without its extension, or a directory's index", () => {
    expect(resolve(files, "src/x.ts", "./a")).toBe("src/a.ts");
    expect(resolve(files, "src/x.ts", "./a.js")).toBe("src/a.ts");
    expect(resolve(files, "src/x.ts", "./b")).toBe("src/b/index.tsx");
  });

  test("finds a name from the package, and a built file's source", () => {
    expect(resolve(files, "vite.config.ts", "src/c.ts")).toBe("src/c.ts");
    expect(resolve(files, "package.json", "./dist/c.js")).toBe("src/c.ts");
  });

  test("leaves packages and URLs alone", () => {
    expect(resolve(files, "src/x.ts", "@scope/a")).toBeUndefined();
    expect(resolve(files, "src/x.ts", "https://a")).toBeUndefined();
  });
});

describe("packs", () => {
  test("packs what `files` includes and does not exclude", () => {
    const files = ["src/**", "!src/**/*.fixture.ts"];
    expect(packs(files, "src/a.ts")).toBe(true);
    expect(packs(files, "src/a.fixture.ts")).toBe(false);
    expect(packs(files, "tools/a.ts")).toBe(false);
    expect(packs(["dist"], "dist/a.js")).toBe(true);
    expect(packs(undefined, "anything.ts")).toBe(true);
  });
});

describe("unreached", () => {
  test("a file no entry, test or tool reaches fails", () => {
    expect(
      unreached(shipping(), [
        file("src/index.ts", 'import "./used";'),
        file("src/used.ts"),
        file("src/forgotten.ts"),
      ]),
    ).toEqual({ testOnly: [], unreached: ["src/forgotten.ts"] });
  });

  test("a published file only tests reach fails; a fixture does not", () => {
    expect(
      unreached(shipping(), [
        file("src/index.ts"),
        file("src/a.test.ts", 'import "./helper"; import "./held.fixture";'),
        file("src/helper.ts"),
        file("src/held.fixture.ts"),
      ]),
    ).toEqual({ testOnly: ["src/helper.ts"], unreached: [] });
  });

  test("an unpublished package may keep test helpers anywhere", () => {
    expect(
      unreached(
        shipping({ manifest: { exports: "./src/index.ts", private: true } }),
        [
          file("src/index.ts"),
          file("src/a.test.ts", 'import "./helper";'),
          file("src/helper.ts"),
        ],
      ),
    ).toEqual({ testOnly: [], unreached: [] });
  });

  test("scripts, builds, Next's routes and files outside name entries", () => {
    expect(
      unreached(
        shipping({
          manifest: { private: true, scripts: { check: "bun src/check.ts" } },
          namedOutside: ["platform/kit/src/run.ts", "platform/kit/nix/module"],
          next: true,
        }),
        [
          file("src/check.ts"),
          file("src/run.ts"),
          file("nix/module/a.ts"),
          file("src/app/docs/page.tsx"),
          file("vite.config.ts", 'build({ entry: "src/main.tsx" })'),
          file("src/main.tsx", 'spawn(join(dir, "child.ts"))'),
          file("src/child.ts"),
          file("BUILD.gn", 'inputs = [ "src/layer.js" ]'),
          file("src/layer.js"),
          file("README.md", "src/only-documented.ts"),
          file("src/only-documented.ts"),
        ],
      ),
    ).toEqual({ testOnly: [], unreached: ["src/only-documented.ts"] });
  });
});

describe("exportGroups", () => {
  const kit = (files: File[]) =>
    exportGroups(
      shipping({
        manifest: {
          exports: {
            "./a": "./src/a.ts",
            "./b": "./src/b.ts",
            "./c": "./src/c.ts",
            "./preset": "./src/preset.ts",
          },
        },
      }),
      files,
    );

  test("exports sharing a file are one group; a leaf is no group", () => {
    expect(
      kit([
        file("src/a.ts", 'import "./shared";'),
        file("src/b.ts", 'import "./shared";'),
        file("src/c.ts", 'import "./a";'),
        file("src/shared.ts"),
        file("src/preset.ts"),
      ]),
    ).toEqual([["src/a.ts", "src/b.ts", "src/c.ts"]]);
  });

  test("exports that share nothing are separate groups", () => {
    expect(
      kit([
        file("src/a.ts", 'import "./own-a";'),
        file("src/b.ts", 'import "./own-b";'),
        file("src/c.ts", 'import "./own-b";'),
        file("src/own-a.ts"),
        file("src/own-b.ts"),
        file("src/preset.ts"),
      ]),
    ).toEqual([["src/a.ts"], ["src/b.ts", "src/c.ts"]]);
  });
});
