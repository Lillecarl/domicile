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

/** Evaluates `config` with the Domicile installed in `libexec`, and returns the last step it reports. */
const evaluated = async (libexec: string, config: string) => {
  const child = Bun.spawn(
    [
      "bun",
      join(ROOT, MAIN),
      "--evaluate",
      config,
      "--domicile",
      join(libexec, "workspace"),
      "--cache",
      join(libexec, "cache"),
    ],
    { cwd: ROOT, stdout: "pipe" },
  );
  const steps = await new Response(child.stdout).text();
  return JSON.parse(steps.trim().split("\n").at(-1) ?? "");
};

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
});
