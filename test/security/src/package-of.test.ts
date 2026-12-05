import { describe, expect, it } from "bun:test";

import { packageOf, uncountedPackagesOf } from "./package-of";

describe("packageOf", () => {
  it("is the nearest directory with a package.json or a Cargo.toml", () => {
    const roots = [
      "platform/agents/mcp",
      "platform/core/engine",
      "shells/manganese/shell",
    ];
    expect(packageOf("platform/agents/mcp/src/web.rs", roots)).toBe(
      "platform/agents/mcp",
    );
    expect(packageOf("platform/core/engine/src/net/x.cc", roots)).toBe(
      "platform/core/engine",
    );
    expect(packageOf("tools/x.ts", roots)).toBe(".");
  });
});

describe(uncountedPackagesOf, () => {
  it("names the test, example and website packages, and no other", () => {
    expect(
      uncountedPackagesOf([
        ["test/support", '{"name":"@d/test-support"}'],
        ["examples/shells/effects", '{"name":"@d/example"}'],
        ["site", '{"name":"@d/site"}'],
        ["platform/sdk/component-library/.storybook", '{"name":"@d/sb"}'],
        ["platform/sdk/x", '{"name":"@d/x"}'],
        ["test/nameless", "{}"],
      ]),
    ).toEqual(new Set(["@d/test-support", "@d/example", "@d/site", "@d/sb"]));
  });
});
