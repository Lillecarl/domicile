import { describe, expect, it } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { build } from "vite";

import { shellBuild } from "../vite-shell";

const NETWORK = { files: { "src/index.ts": 1 }, why: "Fetches." };

/** Writes `files`, by path under `root`. */
const write = async (
  root: string,
  files: Readonly<Record<string, string>>,
): Promise<void> => {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
};

describe("a shell build", () => {
  it("writes each bundled module's package and grants to policies.json", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "policies-file-"));
    try {
      await write(root, {
        "node_modules/dep/index.js": "export const dep = () => 1;\n",
        "node_modules/dep/package.json": JSON.stringify({
          name: "dep",
          policy: { network: NETWORK },
          version: "2.0.0",
        }),
        "package.json": JSON.stringify({
          name: "shell",
          policy: { layer: "app", network: NETWORK },
          version: "1.0.0",
        }),
        "src/index.ts":
          'import { dep } from "dep";\nexport const Shell = () => fetch(String(dep()));\n',
      });
      const shell = shellBuild({ entry: "src/index.ts" });
      await build({
        build: { ...shell.build, outDir: "out", sourcemap: false },
        configFile: false,
        logLevel: "error",
        plugins: shell.plugins,
        root,
      });

      expect(
        JSON.parse(
          await readFile(path.join(root, "out", "policies.json"), "utf8"),
        ),
      ).toEqual({
        generated: [],
        packages: {
          "dep@2.0.0": { modules: ["index.js"], policy: {} },
          "shell@1.0.0": {
            modules: ["src/index.ts"],
            policy: { network: NETWORK },
          },
        },
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  // As home-manager's `recursive = true` and stow link a desk config.
  it("gives the build the files linked into it from elsewhere", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "policies-file-"));
    try {
      await write(root, {
        "cfg/package.json": JSON.stringify({ policy: { network: NETWORK } }),
        "dots/desk/index.ts":
          'import { theme } from "./theme";\nimport { lib } from "../../lib/lib";\nexport const Shell = () => theme + lib();\n',
        "dots/desk/theme.ts": 'export const theme = "dark";\n',
        "dots/package.json": JSON.stringify({ name: "dotfiles" }),
        "lib/lib.ts": "export const lib = () => String(Math.random());\n",
        "lib/package.json": JSON.stringify({
          name: "lib",
          policy: { network: NETWORK },
        }),
        // As a monorepo's root lists its packages.
        "package.json": JSON.stringify({ workspaces: ["lib"] }),
      });
      await mkdir(path.join(root, "cfg", "src"));
      for (const file of ["index.ts", "theme.ts"]) {
        await symlink(
          path.join(root, "dots", "desk", file),
          path.join(root, "cfg", "src", file),
        );
      }
      const shell = shellBuild({ entry: "src/index.ts" });
      await build({
        build: { ...shell.build, outDir: "out", sourcemap: false },
        configFile: false,
        logLevel: "error",
        plugins: shell.plugins,
        root: path.join(root, "cfg"),
      });

      expect(
        JSON.parse(
          await readFile(
            path.join(root, "cfg", "out", "policies.json"),
            "utf8",
          ),
        ),
      ).toEqual({
        generated: [],
        packages: {
          ".": {
            modules: ["../dots/desk/index.ts", "../dots/desk/theme.ts"],
            policy: { network: NETWORK },
          },
          // As a workspace package outside the build.
          lib: { modules: ["lib.ts"], policy: { network: NETWORK } },
        },
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
