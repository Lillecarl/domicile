import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { withViteConfig } from "./vite-config";

/** Merges `{ base: "/ours" }` over what a config that is `text` exports. */
const merged = (text: string) => {
  const file = path.join(
    mkdtempSync(path.join(tmpdir(), "vite-config-")),
    "vite.config.mjs",
  );
  writeFileSync(file, text);
  return withViteConfig(file, "build", { base: "/ours" });
};

describe("withViteConfig", () => {
  it.each([
    ["an object", `{ base: "/theirs", mode: "build" }`],
    ["a promise", `Promise.resolve({ base: "/theirs", mode: "build" })`],
    ["a function", `({ command }) => ({ base: "/theirs", mode: command })`],
    ["an async function", `async ({ command }) => ({ mode: command })`],
  ])("merges ours over %s", async (_, config) => {
    expect(await merged(`export default ${config};`)).toEqual({
      base: "/ours",
      configFile: false,
      mode: "build",
    });
  });

  it("refuses a config that makes no object", async () => {
    await expect(merged("export default () => {};")).rejects.toThrow(
      "must export or return an object",
    );
  });
});
