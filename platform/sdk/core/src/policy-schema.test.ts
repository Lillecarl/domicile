import { describe, expect, it } from "bun:test";

import { grantsOf } from "./policy-schema";

describe(grantsOf, () => {
  it("keeps what the code may use and drops the layout keys", () => {
    const network = { files: { "src/a.ts": 1 }, why: "Fetches." };

    expect(
      grantsOf({
        clusterReason: "One package.",
        endpoints: { "https://a.test/x": { kind: "fetched", why: "X." } },
        env: { HOME: { files: { "src/a.ts": 1 }, why: "Config." } },
        layer: "sdk",
        layerExceptions: { b: "Why." },
        network,
      }),
    ).toEqual({
      endpoints: { "https://a.test/x": { kind: "fetched", why: "X." } },
      env: { HOME: { files: { "src/a.ts": 1 }, why: "Config." } },
      network,
    });
  });
});
