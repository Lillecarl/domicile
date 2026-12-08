import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { build } from "vite";

import { shellBuild } from "../vite-shell";

describe("a shell build", () => {
  // One character past ASCII makes the engine hold the whole module as
  // two-byte text, twice its size, for as long as the shell runs.
  it("writes the module in ASCII", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "shell-build-"));
    try {
      await mkdir(path.join(root, "src"));
      await writeFile(
        path.join(root, "package.json"),
        JSON.stringify({
          name: "shell",
          policy: { layer: "app" },
          version: "1.0.0",
        }),
      );
      await writeFile(
        path.join(root, "src/index.ts"),
        'import "./index.css";\nexport const Shell = () => "Loading… مرحبا";\n',
      );
      await writeFile(
        path.join(root, "src/index.css"),
        'p:before { content: "🐼\u00a0"; }\n',
      );
      const shell = shellBuild({ entry: "src/index.ts" });
      await build({
        build: { ...shell.build, outDir: "out", sourcemap: false },
        configFile: false,
        logLevel: "error",
        plugins: shell.plugins,
        root,
      });

      const module = await readFile(path.join(root, "out", "shell.js"), "utf8");
      expect(module).toContain("Shell");
      expect(module).toContain("content");
      expect([...module].every((character) => character <= "\u007f")).toBe(
        true,
      );
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
