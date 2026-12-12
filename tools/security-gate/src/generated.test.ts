import { describe, expect, it } from "bun:test";
import { join } from "node:path";

import { ENGINE_LAYER, generatedFindings, layerAt } from "./generated";
import { runCommand } from "./run-command";

const trusted = { checkout: join(import.meta.dir, "..", "..", "..") };
const head = (await runCommand(["git", "rev-parse", "HEAD"])).trim();
const checkedIn = await runCommand([
  "git",
  "cat-file",
  "blob",
  `${head}:${ENGINE_LAYER}`,
]);

describe("generatedFindings", () => {
  it("leaves a change that touches neither the layer nor its sources alone", async () => {
    let made = false;
    expect(
      await generatedFindings(
        head,
        ["shells/manganese/shell/src/bar.tsx"],
        trusted,
        () => {
          made = true;
          return Promise.resolve(new Uint8Array());
        },
      ),
    ).toEqual([]);
    expect(made).toBe(false);
  });

  it("passes a layer that is what its sources make", async () => {
    expect(
      await generatedFindings(
        head,
        ["platform/sdk/core/src/desktop/layer.ts"],
        trusted,
        async () => Buffer.from(checkedIn),
      ),
    ).toEqual([]);
  });

  it("refuses a layer that is not what its sources make", async () => {
    for (const changed of [
      ENGINE_LAYER,
      "platform/sdk/core/src/desktop/layer.ts",
      "bun.lock",
    ]) {
      expect(
        (
          await generatedFindings(head, [changed], trusted, async () =>
            Buffer.from(`${checkedIn}x`),
          )
        ).map(({ rule }) => rule),
      ).toEqual(["generated-mismatch"]);
    }
  });

  it("refuses a layer it could not make, saying why in printable text", async () => {
    const [finding] = await generatedFindings(
      head,
      [ENGINE_LAYER],
      trusted,
      () => Promise.reject(new Error("no\u001b[31m bundle")),
    );
    expect(finding?.rule).toBe("generated-mismatch");
    expect(finding?.why).toContain("no [31m bundle");
  });
});

describe("layerAt", () => {
  it("makes the layer checked in at this commit", async () => {
    expect(Buffer.from(await layerAt(head, trusted)).toString("utf8")).toBe(
      checkedIn,
    );
  }, 60_000);
});
