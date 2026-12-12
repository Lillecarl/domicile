import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { engineLayer, LAYER_ENTRY } from "./generate-engine-layer";

/** The layer as the gate makes it: confined to the root. */
const make = (root: string) => engineLayer(root, true);

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

/** A tree holding only these files, by path under the SDK's `src/desktop/`. */
const tree = (files: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), "engine-layer-test-"));
  roots.push(root);
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, dirname(LAYER_ENTRY), name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
};

describe("engineLayer", () => {
  it("returns the layer's two exports", async () => {
    const layer = await make(
      tree({
        "layer.ts":
          "export const desktop = { a: 1 };\nexport const appDesktop = { b: 2 };\n",
      }),
    );
    expect(layer).toContain("return{");
    expect(layer).toContain("appDesktop:");
    expect(layer).toContain("desktop:");
  });

  it("refuses an export name that could carry code into the object", async () => {
    await expect(
      make(
        tree({
          "layer.ts": [
            "const desktop = 2; const appDesktop = 1; const unused = 0;",
            `export { appDesktop, desktop, unused as "Q,globalThis.PWN=1 as Z" };`,
          ].join("\n"),
        }),
      ),
    ).rejects.toThrow("plain names");
  });

  it("refuses exports other than appDesktop and desktop", async () => {
    await expect(
      make(
        tree({
          "layer.ts":
            "export const desktop = 1;\nexport const appDesktop = 2;\nexport const more = 3;\n",
        }),
      ),
    ).rejects.toThrow("exactly appDesktop and desktop");
  });

  it("runs no macro", async () => {
    const root = tree({
      "layer.ts": [
        'import { boom } from "./macro.ts" with { type: "macro" };',
        "export const desktop = boom();",
        "export const appDesktop = 1;",
      ].join("\n"),
      "macro.ts": `export const boom = () => { require("node:fs").writeFileSync(${JSON.stringify(join(tmpdir(), "engine-layer-macro-ran"))}, "x"); return 1; };`,
    });
    rmSync(join(tmpdir(), "engine-layer-macro-ran"), { force: true });
    await expect(make(root)).rejects.toThrow();
    expect(
      await Bun.file(join(tmpdir(), "engine-layer-macro-ran")).exists(),
    ).toBe(false);
  });

  it("refuses a layer that reads a file outside its tree", async () => {
    const outside = join(tmpdir(), `engine-layer-outside-${process.pid}.txt`);
    writeFileSync(outside, "secret");
    try {
      await expect(
        make(
          tree({
            "layer.ts": [
              `import text from ${JSON.stringify(outside)} with { type: "text" };`,
              "export const desktop = text;",
              "export const appDesktop = 1;",
            ].join("\n"),
          }),
        ),
      ).rejects.toThrow("outside");
    } finally {
      rmSync(outside, { force: true });
    }
  });
});
