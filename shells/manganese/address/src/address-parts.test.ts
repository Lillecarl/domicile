import { describe, expect, it } from "bun:test";

import { addressParts } from "./address-parts";

describe("addressParts", () => {
  it("parts an address after its site", () => {
    expect(addressParts("https://a.example:8080/docs?q=1#top")).toEqual({
      rest: "/docs?q=1#top",
      site: "https://a.example:8080",
    });
  });

  it("keeps a sign-in before the site with it", () => {
    expect(addressParts("https://user@b.example/")).toEqual({
      rest: "/",
      site: "https://user@b.example",
    });
  });

  it("finds no site in an address without one", () => {
    expect(addressParts("data:text/html,https://b.example/")).toEqual({
      rest: "data:text/html,https://b.example/",
      site: "",
    });
  });
});
