import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

it("keeps the host's --import options as they were at start, and no other, whatever the app does to execArgv", async () => {
  const folder = await mkdtemp(join(tmpdir(), "host-node-args-"));
  const script = join(folder, "app.mjs");
  const loader = join(folder, "loader.mjs");
  await writeFile(loader, "");
  await writeFile(
    script,
    `const { HOST_NODE_ARGS } = await import(${JSON.stringify(join(import.meta.dirname, "host-node-args.ts"))});
    // As an app does, so its forks drop --inspect.
    process.execArgv.length = 0;
    console.log(JSON.stringify([HOST_NODE_ARGS, Object.isFrozen(HOST_NODE_ARGS)]));`,
  );
  const ran = spawnSync(
    process.execPath,
    ["--no-warnings", `--import=${loader}`, "--inspect-port", "0", script],
    { encoding: "utf8" },
  );
  await rm(folder, { force: true, recursive: true });

  assert.equal(ran.stderr, "");
  assert.deepEqual(JSON.parse(ran.stdout), [[`--import=${loader}`], true]);
});
