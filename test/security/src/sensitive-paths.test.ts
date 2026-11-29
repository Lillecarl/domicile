import { describe, expect, it } from "bun:test";

import { sensitivePathFindings } from "./sensitive-paths";

describe("sensitivePathFindings", () => {
  it("flags a change to CI, to the gate, and to a generated file's check", () => {
    expect(
      sensitivePathFindings([
        { path: ".github/workflows/e2e.yml" },
        { path: "test/security/src/gate.ts" },
        { path: "platform/core/engine/tests/test-engine-layer-is-the-sdks.sh" },
        { path: "shells/manganese/shell/src/bar.tsx" },
      ]).map((finding) => finding.path),
    ).toEqual([
      ".github/workflows/e2e.yml",
      "test/security/src/gate.ts",
      "platform/core/engine/tests/test-engine-layer-is-the-sdks.sh",
    ]);
  });

  it("flags a change to what configures the other checks", () => {
    expect(
      sensitivePathFindings([
        { path: "biome.json" },
        { path: "test/architecture/layers.json" },
        { path: "test/duplication/clones-baseline.json" },
        { path: "bunfig.toml" },
        { path: "renovate.json" },
        { path: "platform/sdk/core/biome.json" },
      ]).map((finding) => finding.path),
    ).toEqual([
      "biome.json",
      "test/architecture/layers.json",
      "test/duplication/clones-baseline.json",
      "bunfig.toml",
      "renovate.json",
    ]);
  });

  it("flags a file renamed out of a sensitive path", () => {
    expect(
      sensitivePathFindings([
        { oldPath: ".github/scripts/npm-otp.sh", path: "tools/npm-otp.sh" },
      ]).map((finding) => finding.path),
    ).toEqual([".github/scripts/npm-otp.sh"]);
  });
});
