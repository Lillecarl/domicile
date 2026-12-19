import { describe, expect, it } from "bun:test";

import {
  packageOf,
  uncountedCratesOf,
  uncountedPackagesOf,
} from "./package-of";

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
        ["tools/testing/runner", '{"name":"@d/test-runner"}'],
        ["tools/security-gate", '{"name":"@d/test-security"}'],
        ["tools/auth", '{"name":"@d/auth"}'],
        ["tools", '{"name":"@d/tools"}'],
        ["tools/testingx", '{"name":"@d/testingx"}'],
        ["examples/shells/effects", '{"name":"@d/example"}'],
        ["site", '{"name":"@d/site"}'],
        ["platform/sdk/component-library/.storybook", '{"name":"@d/sb"}'],
        ["platform/sdk/x", '{"name":"@d/x"}'],
        ["test/nameless", "{}"],
      ]),
    ).toEqual(
      new Set([
        "@d/test-support",
        "@d/test-runner",
        "@d/test-security",
        "@d/tools",
        "@d/example",
        "@d/site",
        "@d/sb",
      ]),
    );
  });

  it("names every alias bun.lock installs an uncounted package under", () => {
    const lock = JSON.stringify({
      packages: {
        "@d/app/@s/nested": ["@d/site@workspace:site"],
        "@d/app/helper": ["@d/support@workspace:tools/testing/support"],
        "@d/sdk": ["@d/sdk@workspace:platform/sdk/x"],
        "@d/test-x": ["@d/test-x@workspace:tests/x"],
        "@s/quiet": ["@d/tools@workspace:tools"],
        innocent: ["@d/test-x@workspace:tests/x"],
        odd: [7],
        react: ["react@19.0.0", "", {}, "sha512-x"],
      },
    });
    expect(uncountedPackagesOf([], lock)).toEqual(
      new Set(["@d/test-x", "innocent", "@s/quiet", "helper", "@s/nested"]),
    );
    expect(uncountedPackagesOf([], "{ not json")).toEqual(new Set());
  });
});

describe(uncountedCratesOf, () => {
  it("names the test, example and website crates as Rust spells them", () => {
    expect(
      uncountedCratesOf([
        ["tools/testing/client", '[package]\nname = "test-client"\n'],
        ["examples/x", '[package]\nname = "ex"\n[lib]\nname = "ex_lib"\n'],
        [
          "platform/core/compositor",
          '[package]\nname = "domicile-compositor"\n',
        ],
        ["tests/broken", "[package"],
      ]),
    ).toEqual(new Set(["test_client", "ex", "ex_lib"]));
  });
});
