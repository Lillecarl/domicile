import { describe, expect, it } from "bun:test";

import {
  PAGE_IDS,
  PageId,
  pageName,
  placeAddressed,
  placeNamed,
  unknownPage,
} from "./pages";

describe(placeNamed, () => {
  it("finds a page by its name in the address", () => {
    expect(placeNamed("#privacy")).toEqual({ page: PageId.Privacy });
    expect(placeNamed("#site-data")).toEqual({ page: PageId.SiteData });
    expect(placeNamed("#Privacy")).toEqual({ page: PageId.Privacy });
  });

  it("finds none for no name or one no page has", () => {
    expect(placeNamed("")).toBeUndefined();
    expect(placeNamed("#")).toBeUndefined();
    expect(placeNamed("#nowhere")).toBeUndefined();
  });

  it("finds a flag on the Flags page", () => {
    expect(placeNamed("#flags/overlay-scrollbars")).toEqual({
      flag: "overlay-scrollbars",
      page: PageId.Flags,
    });
    expect(placeNamed("#flags/")).toBeUndefined();
    expect(placeNamed("#privacy/overlay-scrollbars")).toBeUndefined();
  });

  it("finds none, not throwing, for a hash with a bad escape", () => {
    expect(placeNamed("#%")).toBeUndefined();
    expect(placeNamed("#%E0%A4%A")).toBeUndefined();
  });

  it("finds every page by its own name", () => {
    for (const page of PAGE_IDS) {
      expect(placeNamed(`#${pageName(page)}`)).toEqual({ page });
    }
  });

  it("finds a page by its title in kebab case", () => {
    for (const [name, page] of [
      ["touchpad-and-mouse", PageId.Pointer],
      ["power-and-lock", PageId.Power],
      ["site-permissions", PageId.Permissions],
      ["desktop-options", PageId.Shell],
      ["chromium-flags", PageId.Flags],
    ] as const) {
      expect(placeNamed(`#${name}`)).toEqual({ page });
    }
  });

  it("finds the page that holds what a page of its own once did", () => {
    expect(placeNamed("#launcher")).toEqual({ page: PageId.Apps });
    expect(placeNamed("#startup")).toEqual({ page: PageId.Apps });
    expect(placeNamed("#code")).toEqual({ page: PageId.Advanced });
    expect(placeNamed("#troubleshooting")).toEqual({ page: PageId.Advanced });
  });
});

describe(placeAddressed, () => {
  it("finds a page by the address's hash", () => {
    expect(placeAddressed({ hash: "#privacy", pathname: "/" })).toEqual({
      page: PageId.Privacy,
    });
  });

  it("finds a page by the address's path when the hash names none", () => {
    expect(placeAddressed({ hash: "", pathname: "/privacy" })).toEqual({
      page: PageId.Privacy,
    });
    expect(placeAddressed({ hash: "", pathname: "/Site-Data/" })).toEqual({
      page: PageId.SiteData,
    });
    expect(placeAddressed({ hash: "#nowhere", pathname: "/privacy" })).toEqual({
      page: PageId.Privacy,
    });
  });

  it("goes by the hash over the path", () => {
    expect(
      placeAddressed({ hash: "#site-data", pathname: "/privacy" }),
    ).toEqual({ page: PageId.SiteData });
  });

  it("finds none for an address that names no page", () => {
    expect(placeAddressed({ hash: "", pathname: "/" })).toBeUndefined();
    expect(
      placeAddressed({ hash: "", pathname: "/privacy/more" }),
    ).toBeUndefined();
  });

  it("finds none, not throwing, for a path with a bad escape", () => {
    expect(placeAddressed({ hash: "", pathname: "/%" })).toBeUndefined();
    expect(placeAddressed({ hash: "", pathname: "/%E0%A4%A" })).toBeUndefined();
  });
});

describe(unknownPage, () => {
  it("is what a hash names when Settings has no such page", () => {
    expect(unknownPage("#Nowhere")).toBe("Nowhere");
    expect(unknownPage("#%")).toBe("%");
  });

  it("is nothing for a hash that names a page, setup or nothing", () => {
    for (const hash of ["#privacy", "#flags/x", "#setup", "#", ""]) {
      expect(unknownPage(hash)).toBeUndefined();
    }
  });
});
