import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";

it("serves the app Node's own child_process, with a fork that starts its child as Node, to require and import alike", async () => {
  const folder = await mkdtemp(join(tmpdir(), "served-child-process-"));
  const script = join(folder, "app.mjs");
  // Stands in for Node, which the engine's program run as Node would take
  // ELECTRON_RUN_AS_NODE out of its own environment as it starts.
  const node = join(folder, "node.sh");
  await writeFile(
    node,
    `#!/bin/sh\neval "last=\\\${$#}"\nprintf '%s|%s|%s' "$ELECTRON_RUN_AS_NODE" "$KEPT" "\${last##*/}"\n`,
    { mode: 0o755 },
  );
  await writeFile(
    script,
    `const { serveModules } = await import(${JSON.stringify(join(import.meta.dirname, "host-hand-offs.ts"))});
    serveModules({}, {});
    const { createRequire } = await import("node:module");
    const { promisify } = await import("node:util");
    const node = process.getBuiltinModule("node:child_process");
    const required = createRequire(import.meta.url)("child_process");
    const imported = await import("node:child_process");
    const printed = (child) => new Promise((resolve) => {
      let text = "";
      child.stdout.on("data", (chunk) => { text += chunk; });
      child.once("exit", () => resolve(text));
    });
    const options = { env: { KEPT: "yes" }, execPath: ${JSON.stringify(node)}, silent: true };
    console.log(JSON.stringify({
      forked: await printed(required.fork("child.mjs", ["a"], options)),
      forkedWithOptionsOnly: await printed(imported.fork("child.mjs", options)),
      forkedWithNoArguments: await printed(imported.fork("child.mjs", undefined, options)),
      wrongType: (() => { try { required.fork("child.mjs", "bad"); return "forked"; } catch (error) { return error.code; } })(),
      nodes: [
        required.spawn === node.spawn,
        required.exec === node.exec,
        imported.execFile === node.execFile,
        imported.fork === required.fork,
        imported.default === required,
        required === createRequire(import.meta.url)("node:child_process"),
      ],
      // As an app's modules each do: the custom one, each time.
      promisified: [
        promisify(required.exec) === promisify(imported.exec),
        promisify(imported.execFile) === node.execFile[promisify.custom],
      ],
    }));`,
  );
  const ran = spawnSync(process.execPath, ["--no-warnings", script], {
    encoding: "utf8",
    // Node on the engine's program too.
    // biome-ignore lint/style/noProcessEnv: the test's own
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  await rm(folder, { force: true, recursive: true });

  assert.equal(ran.stderr, "");
  assert.deepEqual(JSON.parse(ran.stdout), {
    forked: "1|yes|a",
    forkedWithNoArguments: "1|yes|child.mjs",
    forkedWithOptionsOnly: "1|yes|child.mjs",
    nodes: [true, true, true, true, true, true],
    promisified: [true, true],
    wrongType: "ERR_INVALID_ARG_TYPE",
  });
});
