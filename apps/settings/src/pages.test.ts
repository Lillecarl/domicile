import { describe, expect, it } from "bun:test";

import { PAGES, PageId, pageAddressed, pageName, pageNamed } from "./pages";

describe(pageNamed, () => {
  it("finds a page by its name in the address", () => {
    expect(pageNamed("#privacy")).toBe(PageId.Privacy);
    expect(pageNamed("#site-data")).toBe(PageId.SiteData);
    expect(pageNamed("#Privacy")).toBe(PageId.Privacy);
  });

  it("finds none for no name or one no page has", () => {
    expect(pageNamed("")).toBeUndefined();
    expect(pageNamed("#")).toBeUndefined();
    expect(pageNamed("#nowhere")).toBeUndefined();
  });

  it("finds none, not throwing, for a hash with a bad escape", () => {
    expect(pageNamed("#%")).toBeUndefined();
    expect(pageNamed("#%E0%A4%A")).toBeUndefined();
  });

  it("finds every page by its own name", () => {
    for (const page of PAGES) {
      expect(pageNamed(`#${pageName(page.id)}`)).toBe(page.id);
    }
  });
});

describe(pageAddressed, () => {
  it("finds a page by the address's hash", () => {
    expect(pageAddressed({ hash: "#privacy", pathname: "/" })).toBe(
      PageId.Privacy,
    );
  });

  it("finds a page by the address's path when the hash names none", () => {
    expect(pageAddressed({ hash: "", pathname: "/privacy" })).toBe(
      PageId.Privacy,
    );
    expect(pageAddressed({ hash: "", pathname: "/Site-Data/" })).toBe(
      PageId.SiteData,
    );
    expect(pageAddressed({ hash: "#nowhere", pathname: "/privacy" })).toBe(
      PageId.Privacy,
    );
  });

  it("goes by the hash over the path", () => {
    expect(pageAddressed({ hash: "#site-data", pathname: "/privacy" })).toBe(
      PageId.SiteData,
    );
  });

  it("finds none for an address that names no page", () => {
    expect(pageAddressed({ hash: "", pathname: "/" })).toBeUndefined();
    expect(
      pageAddressed({ hash: "", pathname: "/privacy/more" }),
    ).toBeUndefined();
  });

  it("finds none, not throwing, for a path with a bad escape", () => {
    expect(pageAddressed({ hash: "", pathname: "/%" })).toBeUndefined();
    expect(pageAddressed({ hash: "", pathname: "/%E0%A4%A" })).toBeUndefined();
  });
});
