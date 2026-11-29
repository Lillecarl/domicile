import { describe, expect, it } from "bun:test";

import { capabilitiesOf, packageOf } from "./capabilities";

describe("capabilitiesOf", () => {
  it("reads network, process, environment and dynamic-global use in TS", () => {
    expect(
      capabilitiesOf("a.ts", 'const r = await fetch("https://x.test");'),
    ).toEqual(["network"]);
    expect(
      capabilitiesOf("a.ts", 'import { createConnection } from "node:net";'),
    ).toEqual(["network"]);
    expect(capabilitiesOf("a.ts", "const p = Bun.spawn([cmd]);")).toEqual([
      "process",
    ]);
    expect(capabilitiesOf("a.ts", 'import { $ } from "bun";')).toEqual([
      "process",
    ]);
    expect(capabilitiesOf("a.ts", "const home = process.env.HOME;")).toEqual([
      "environment",
    ]);
    expect(
      capabilitiesOf("a.tsx", 'const f = globalThis["fe" + "tch"];'),
    ).toEqual(["dynamic-global"]);
    expect(capabilitiesOf("a.ts", "const f = globalThis.fetch;")).toEqual([
      "network",
    ]);
    expect(capabilitiesOf("a.ts", "const f = fetch;")).toEqual(["network"]);
    expect(
      capabilitiesOf(
        "a.ts",
        "const prefetchAll = refetch(x) || query.fetch();",
      ),
    ).toEqual([]);
  });

  it("reads them in Rust and in the engine's C++ and GN", () => {
    expect(capabilitiesOf("a.rs", "use std::net::TcpStream;")).toEqual([
      "network",
    ]);
    expect(capabilitiesOf("a.rs", "let c = reqwest::Client::new();")).toEqual([
      "network",
    ]);
    expect(capabilitiesOf("a.rs", "std::process::Command::new(bin)")).toEqual([
      "process",
    ]);
    expect(
      capabilitiesOf("a.rs", "use std::process::{Command, Stdio};"),
    ).toEqual(["process"]);
    expect(
      capabilitiesOf("a.rs", "use std::net::{Ipv4Addr, TcpStream};"),
    ).toEqual(["network"]);
    expect(
      capabilitiesOf(
        "a.rs",
        "use std::process::ExitCode; let a: std::net::Ipv4Addr;",
      ),
    ).toEqual([]);
    expect(capabilitiesOf("a.rs", 'let v = std::env::var("X");')).toEqual([
      "environment",
    ]);
    expect(
      capabilitiesOf(
        "a.cc",
        '#include "services/network/public/cpp/simple_url_loader.h"',
      ),
    ).toEqual(["network"]);
    expect(capabilitiesOf("BUILD.gn", '    "//net",')).toEqual(["network"]);
  });

  it("reads nothing in a comment line", () => {
    expect(
      capabilitiesOf("a.ts", "  // fetch the page, then spawn the helper"),
    ).toEqual([]);
    expect(
      capabilitiesOf("a.rs", "    /// Opens a TcpStream to the relay."),
    ).toEqual([]);
    expect(capabilitiesOf("a.ts", "   * process.env is read once.")).toEqual(
      [],
    );
  });

  it("reads nothing in tests, docs and other files", () => {
    expect(capabilitiesOf("a.test.ts", "fetch(x)")).toEqual([]);
    expect(
      capabilitiesOf("pkg/tests/a.rs", "use std::net::TcpStream;"),
    ).toEqual([]);
    expect(capabilitiesOf("README.md", "fetch(x)")).toEqual([]);
  });
});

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
