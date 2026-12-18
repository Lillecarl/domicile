import { describe, expect, it } from "bun:test";
import { chmod, mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { nodeOn } from "./sandboxed-env.ts";

const directories = async () => {
  const root = await mkdtemp(join(tmpdir(), "sandboxed-env-"));
  const stand = join(root, "bun-node");
  const real = join(root, "node-bin");
  await mkdir(stand);
  await mkdir(real);
  const bun = join(root, "bun");
  await writeFile(bun, "#!/bin/sh\n");
  await chmod(bun, 0o755);
  await symlink(bun, join(stand, "node"));
  const node = join(real, "node");
  await writeFile(node, "#!/bin/sh\n");
  await chmod(node, 0o755);
  return { node, real, stand };
};

describe("nodeOn", () => {
  it("passes over the node `bun run` puts first, which is Bun", async () => {
    const { node, real, stand } = await directories();

    expect(nodeOn(`${stand}:${real}`)).toBe(node);
  });

  it("throws when only Bun answers to node", async () => {
    const { stand } = await directories();

    expect(() => nodeOn(stand)).toThrow(`no Node on PATH (${stand})`);
  });
});
