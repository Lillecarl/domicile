import { describe, expect, it } from "bun:test";

import { plainSockets } from "./bus.ts";

describe("plainSockets", () => {
  it("opens each unix path as a plain socket, keeping every other address and parameter", () => {
    expect(
      plainSockets(
        "unix:path=/run/user/1/bus,guid=abc;unix:guid=d,path=/tmp/b;unix:abstract=/tmp/x;tcp:host=localhost,port=1",
      ),
    ).toBe(
      "unix:socket=/run/user/1/bus,guid=abc;unix:guid=d,socket=/tmp/b;unix:abstract=/tmp/x;tcp:host=localhost,port=1",
    );
  });
});
