import { describe, expect, it } from "bun:test";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";

import { deskPlayers } from "./react";

describe("the desk's player watch", () => {
  it("is one per desktop", () => {
    const { domicile } = new FakeDomicileHost();

    expect(deskPlayers(domicile)).toBe(deskPlayers(domicile));
  });
});
