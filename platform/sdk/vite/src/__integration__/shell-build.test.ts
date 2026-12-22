import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { build } from "vite";

import { shellBuild } from "../vite-shell";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { force: true, recursive: true })),
  );
});

/** Build a shell from `files`, and return the directory it was written to. */
const built = async (files: Record<string, string>): Promise<string> => {
  const root = await mkdtemp(path.join(tmpdir(), "shell-build-"));
  roots.push(root);
  await mkdir(path.join(root, "src"));
  const manifest = {
    name: "shell",
    policy: { layer: "app" },
    version: "1.0.0",
  };
  await Promise.all(
    Object.entries({
      "package.json": JSON.stringify(manifest),
      ...files,
    }).map(([name, text]) => Bun.write(path.join(root, name), text)),
  );
  const shell = shellBuild({ entry: "src/index.ts" });
  await build({
    base: "./",
    build: { ...shell.build, outDir: "out" },
    configFile: false,
    logLevel: "error",
    plugins: shell.plugins,
    root,
  });
  return path.join(root, "out");
};

/** Bytes past Vite's limit for inlining an asset. */
const LARGE = "x".repeat(10_000);

describe("a shell build", () => {
  // One character past ASCII makes the engine hold the whole module as
  // two-byte text, twice its size, for as long as the shell runs.
  it("writes the module in ASCII", async () => {
    const out = await built({
      "src/index.css": 'p:before { content: "🐼\u00a0"; }\n',
      "src/index.ts":
        'import "./index.css";\nexport const Shell = () => "Loading… مرحبا";\n',
    });

    const module = await readFile(path.join(out, "shell.js"), "utf8");
    expect(module).toContain("Shell");
    expect(module).toContain("content");
    expect([...module].every((character) => character <= "\u007f")).toBe(true);
  });

  // The CSS is in the document, so that is what its URLs resolve against.
  it("names the files its CSS uses by their paths from the document", async () => {
    const out = await built({
      "src/desk.png": LARGE,
      "src/desk.ttf": `${LARGE}font`,
      "src/index.css":
        '@font-face { font-family: Desk; src: url("./desk.ttf"); }\nbody { background: url("./desk.png"); }\n',
      "src/index.ts": 'import "./index.css";\nexport const Shell = () => {};\n',
    });

    const module = await readFile(path.join(out, "shell.js"), "utf8");
    const urls = [...module.matchAll(/url\(([^)]+)\)/g)].map(([, url]) =>
      String(url),
    );
    expect(urls).toHaveLength(2);
    for (const url of urls) {
      expect(await readFile(path.join(out, url), "utf8")).toContain(LARGE);
    }
  });

  // Vite's preload rejects the import when a stylesheet it lists is missing.
  it("lets a module with its own CSS load late", async () => {
    const out = await built({
      "src/index.ts":
        'export const Shell = async () => (await import("./panel")).panel;\n',
      "src/panel.css": "aside { color: red; }\n",
      "src/panel.ts": 'import "./panel.css";\nexport const panel = "panel";\n',
    });

    const names = await readdir(out, { recursive: true });
    expect(names.filter((name) => name.endsWith(".css"))).toEqual([]);
    const module = await readFile(path.join(out, "shell.js"), "utf8");
    expect(module).toContain("aside");
    expect(module).not.toMatch(/panel-[^"]*\.css/);
  });

  it("maps the module to its source past the CSS it starts with", async () => {
    const out = await built({
      "src/index.css": "body { color: red; }\n",
      "src/index.ts":
        'import "./index.css";\n\nexport const Shell = () => {\n  throw new Error("boom");\n};\n',
    });

    const lines = (await readFile(path.join(out, "shell.js"), "utf8")).split(
      "\n",
    );
    const { mappings } = JSON.parse(
      await readFile(path.join(out, "shell.js.map"), "utf8"),
    );
    // A `;` ends each of the module's lines, and the CSS's lines map nowhere.
    expect(
      String(mappings)
        .split(";")
        .findIndex((line) => line !== ""),
    ).toBe(lines.findIndex((line) => line.includes("boom")));
  });
});
