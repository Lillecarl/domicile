import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { env } from "node:process";

import { sandboxedEnv } from "@domicile-desktop/sandbox/sandboxed-env";

/** The Domicile checkout, which the builder builds with. */
const ROOT = join(import.meta.dir, "../../../..");

const MAIN = "tools/builder/src/main.ts";

/** Builds the vanilla example into a new cache, sandboxed as a Domicile install runs the builder, or as plain Bun runs it. */
const build = async (sandboxed: boolean) => {
  const cache = await mkdtemp(join(tmpdir(), "builder-cache-"));
  const child = Bun.spawn(
    [
      "bun",
      join(ROOT, MAIN),
      "--entry",
      join(ROOT, "examples/shells/vanilla/shell.js"),
      "--domicile",
      ROOT,
      "--cache",
      cache,
    ],
    {
      cwd: ROOT,
      env: {
        ...env,
        ...(sandboxed ? await sandboxedEnv(ROOT, [MAIN]) : {}),
      },
      stderr: "pipe",
      stdout: "pipe",
    },
  );
  const [code, stderr] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
  ]);
  return { cache, code, files: await filesIn(cache), stderr };
};

/** Runs the builder with `args`, its temporary files in `scratch`, and returns the last step it reports. */
const lastStep = async (args: readonly string[], scratch = tmpdir()) => {
  const child = Bun.spawn(["bun", join(ROOT, MAIN), ...args], {
    cwd: ROOT,
    env: { ...env, TMPDIR: scratch },
    stdout: "pipe",
  });
  const steps = await new Response(child.stdout).text();
  return JSON.parse(steps.trim().split("\n").at(-1) ?? "");
};

/** Builds `entry` into `cache`, and returns the last step the builder reports. */
const built = (entry: string, cache: string, scratch?: string) =>
  lastStep(["--entry", entry, "--domicile", ROOT, "--cache", cache], scratch);

/** Evaluates `config` with the Domicile installed in `libexec`, and returns the last step it reports. */
const evaluated = (libexec: string, config: string) =>
  lastStep([
    "--evaluate",
    config,
    "--domicile",
    join(libexec, "workspace"),
    "--cache",
    join(libexec, "cache"),
  ]);

/** Each file under `directory`, by its path there, with its text. */
const filesIn = async (directory: string) =>
  Object.fromEntries(
    await Promise.all(
      (await readdir(directory, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map(async (entry) => {
          const file = join(entry.parentPath, entry.name);
          return [relative(directory, file), await readFile(file, "utf8")];
        }),
    ),
  );

describe("domicile-builder", () => {
  it("builds a shell in the sandbox as plain Bun does, using nothing its policies don't grant", async () => {
    const [plain, sandboxed] = await Promise.all([build(false), build(true)]);
    expect(sandboxed.code).toBe(0);
    expect(sandboxed.stderr).not.toContain("domicile-sandbox:");
    expect(Object.keys(sandboxed.files).length).toBeGreaterThan(0);
    expect(sandboxed.files).toEqual(plain.files);
  }, 60_000);

  it("builds a shell by its vite config, and leaves its package.json as it is", async () => {
    const desk = await mkdtemp(join(tmpdir(), "builder-desk-"));
    const manifest = JSON.stringify({
      devDependencies: { greeting: "file:./greeting" },
      name: "desk",
    });
    await mkdir(join(desk, "greeting"));
    await Promise.all(
      Object.entries({
        "greeting/index.js": `export const greeting = "hello";`,
        "greeting/package.json": JSON.stringify({
          main: "index.js",
          name: "greeting",
          version: "1.0.0",
        }),
        "name.ts": `export const name = "desk";`,
        "note.txt": "a note",
        "package.json": manifest,
        "shell.ts": `import { greeting } from "greeting";
          import note from "./note.txt?raw";
          import { name } from "~/name";
          export const Shell = (root) => root.append(greeting, note, name);`,
        "vite.config.mjs": `export default {
          resolve: { alias: { "~": import.meta.dirname } },
        };`,
      }).map(([file, text]) => writeFile(join(desk, file), text)),
    );

    const step = await built(
      join(desk, "shell.ts"),
      await mkdtemp(join(tmpdir(), "builder-cache-")),
    );

    expect(step).toMatchObject({ cached: false, step: "built" });
    expect(await readFile(join(desk, "package.json"), "utf8")).toBe(manifest);
    const module = await readFile(join(step.root, "shell.js"), "utf8");
    expect(module).toContain("hello");
    expect(module).toContain("a note");
  }, 60_000);

  it("builds again after an upgrade in place", async () => {
    const libexec = await mkdtemp(join(tmpdir(), "builder-install-"));
    const config = join(libexec, "desk", "domicile.ts");
    const version = join(libexec, "version");
    await mkdir(join(libexec, "workspace"));
    await mkdir(join(libexec, "desk"));
    await writeFile(config, "export const displays = [];\n");
    await writeFile(version, "domicile 1.3.1\ncommit   aaaa\n");
    expect(await evaluated(libexec, config)).toMatchObject({
      cached: false,
      step: "evaluated",
    });
    expect(await evaluated(libexec, config)).toMatchObject({
      cached: true,
      step: "evaluated",
    });
    await writeFile(version, "domicile 1.3.1\ncommit   bbbb\n");
    expect(await evaluated(libexec, config)).toMatchObject({
      cached: false,
      step: "evaluated",
    });
  });

  it("never serves a build that failed partway from its cache", async () => {
    const desk = await mkdtemp(join(tmpdir(), "builder-desk-"));
    const entry = join(desk, "shell.ts");
    const cache = join(desk, "cache");
    await writeFile(
      entry,
      `export const options = (() => { throw new Error("no options"); })();
       export const Shell = () => undefined;`,
    );
    const failed = { step: "failed", why: "no options" };
    expect(await built(entry, cache)).toEqual(failed);
    expect(await built(entry, cache)).toEqual(failed);
    expect(await readdir(cache)).toEqual([]);
  }, 60_000);

  it("leaves no temporary files", async () => {
    const desk = await mkdtemp(join(tmpdir(), "builder-desk-"));
    const config = join(desk, "domicile.ts");
    const scratch = join(desk, "scratch");
    await mkdir(scratch);
    await writeFile(
      config,
      `export const displays = [];
       export const options = {};
       export const Shell = () => undefined;`,
    );
    const cache = join(desk, "cache");
    expect(
      await lastStep(
        ["--evaluate", config, "--domicile", ROOT, "--cache", cache],
        scratch,
      ),
    ).toMatchObject({ step: "evaluated" });
    expect(await built(config, cache, scratch)).toMatchObject({
      step: "built",
    });
    expect(await readdir(scratch)).toEqual([]);
  }, 60_000);
});
