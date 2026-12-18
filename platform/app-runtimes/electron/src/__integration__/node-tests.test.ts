// The tests of what runs only on Node, such as a utility process's IPC with
// its parent, which Bun can't be. `node --test` runs them, on the Node
// `nodeExecutable` finds: `bun run` puts a `node` that is Bun first on PATH.

import { expect, it } from "bun:test";
import { join } from "node:path";
import { nodeExecutable } from "@domicile-desktop/sandbox/sandboxed-env";

it("passes the tests that run on Node", async () => {
  const child = Bun.spawn(
    [nodeExecutable(), "--test", "src/**/*.node-test.ts"],
    { cwd: join(import.meta.dir, "../.."), stderr: "pipe", stdout: "pipe" },
  );
  const stdout = await new Response(child.stdout).text();
  const stderr = await new Response(child.stderr).text();

  expect({ code: await child.exited, stderr, stdout }).toMatchObject({
    code: 0,
  });
}, 120_000);
