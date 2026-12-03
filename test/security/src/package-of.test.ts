import { describe, expect, it } from "bun:test";

import { packageOf } from "./package-of";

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
