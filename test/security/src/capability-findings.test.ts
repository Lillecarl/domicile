import { describe, expect, it } from "bun:test";

import { capabilityFindings, capabilityMap } from "./capability-findings";

const ROOTS = ["platform/agents/mcp", "shells/manganese/clock"];

describe("capabilityMap", () => {
  it("lists each package's capabilities, sorted, leaving out packages with none", () => {
    expect(
      capabilityMap(
        [
          {
            line: "use std::process::Command;",
            path: "platform/agents/mcp/src/a.rs",
          },
          {
            line: "use std::net::TcpListener;",
            path: "platform/agents/mcp/src/b.rs",
          },
          {
            line: "const now = Date.now();",
            path: "shells/manganese/clock/src/a.ts",
          },
        ],
        ROOTS,
      ),
    ).toEqual({ "platform/agents/mcp": ["network", "process"] });
  });
});

describe("capabilityFindings", () => {
  it("flags a capability its package is not given, once per file and capability", () => {
    expect(
      capabilityFindings(
        [
          { line: "fetch(a)", path: "shells/manganese/clock/src/a.ts" },
          { line: "fetch(b)", path: "shells/manganese/clock/src/a.ts" },
          {
            line: "use std::net::UdpSocket;",
            path: "platform/agents/mcp/src/c.rs",
          },
          {
            line: "std::process::Command::new(x)",
            path: "platform/agents/mcp/src/c.rs",
          },
        ],
        ROOTS,
        { "platform/agents/mcp": ["network"] },
      ).map((f) => `${f.rule} ${f.path} ${f.why}`),
    ).toEqual([
      "new-capability shells/manganese/clock/src/a.ts shells/manganese/clock gains network, which the capability policy does not give it.",
      "new-capability platform/agents/mcp/src/c.rs platform/agents/mcp gains process, which the capability policy does not give it.",
    ]);
  });
});
