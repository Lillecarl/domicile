import { describe, expect, it } from "bun:test";

import { capabilitiesIn, endpointsIn, policyMap } from "./policy";

describe("policyMap", () => {
  it("puts each package's capabilities and endpoints together, leaving out an empty half", () => {
    const policy = policyMap(
      [
        { line: 'await fetch("https://a.org/x");', path: "pkg/a.ts" },
        { line: 'const A = "https://b.org";', path: "other/a.ts" },
      ],
      ["pkg", "other", "gone"],
      {
        gone: { capabilities: { process: "It ran a helper." } },
        pkg: {
          capabilities: { network: "It reads a.org." },
          endpoints: { "https://a.org/x": { kind: "fetched", why: "w" } },
        },
      },
    );
    expect(policy).toEqual({
      other: { endpoints: { "https://b.org": { kind: "", why: "" } } },
      pkg: {
        capabilities: { network: "It reads a.org." },
        endpoints: { "https://a.org/x": { kind: "fetched", why: "w" } },
      },
    });
    expect(capabilitiesIn(policy)).toEqual({ pkg: ["network"] });
    expect(Object.keys(endpointsIn(policy))).toEqual(["other", "pkg"]);
  });

  it("gives a capability new to a package an empty why", () => {
    expect(
      policyMap([{ line: "Bun.spawn([x]);", path: "pkg/a.ts" }], ["pkg"]),
    ).toEqual({ pkg: { capabilities: { process: "" } } });
  });
});
