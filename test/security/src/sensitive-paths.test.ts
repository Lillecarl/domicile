import { describe, expect, it } from "bun:test";

import { sensitivePathFindings } from "./sensitive-paths";

describe("sensitivePathFindings", () => {
  it("flags a change to CI and to the gate itself", () => {
    expect(
      sensitivePathFindings([
        { path: ".github/workflows/e2e.yml" },
        { path: "test/security/src/gate.ts" },
        { path: "shells/manganese/shell/src/bar.tsx" },
      ]).map((finding) => finding.path),
    ).toEqual([".github/workflows/e2e.yml", "test/security/src/gate.ts"]);
  });

  it("flags a file renamed out of a sensitive path", () => {
    expect(
      sensitivePathFindings([
        { oldPath: ".github/scripts/npm-otp.sh", path: "tools/npm-otp.sh" },
      ]).map((finding) => finding.path),
    ).toEqual([".github/scripts/npm-otp.sh"]);
  });
});
