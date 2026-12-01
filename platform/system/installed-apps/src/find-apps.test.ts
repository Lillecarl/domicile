import { describe, expect, it } from "bun:test";

import type { InstalledApp } from "@domicile-desktop/sdk/system";
import { installedApp } from "./fake-desktop";
import { findApps } from "./find-apps";

const OFFERED: readonly InstalledApp[] = [
  installedApp("0.desktop", "Text Editor"),
  installedApp("1.desktop", "Firefox", {
    genericName: "Web Browser",
    keywords: ["internet", "www"],
  }),
  installedApp("2.desktop", "Files"),
  installedApp("3.desktop", "Terminal Fire Drill"),
];

const names = (found: readonly InstalledApp[]): string[] =>
  found.map(({ name }) => name);

describe("findApps", () => {
  it("matches every word against a name, generic name or keyword, ignoring case", () => {
    expect(names(findApps(OFFERED, "WEB browser", 10))).toStrictEqual([
      "Firefox",
    ]);
    expect(names(findApps(OFFERED, "www", 10))).toStrictEqual(["Firefox"]);
    expect(findApps(OFFERED, "fire nope", 10)).toStrictEqual([]);
  });

  it("puts names that start with the query first, then sorts by name", () => {
    expect(names(findApps(OFFERED, "fi", 10))).toStrictEqual([
      "Files",
      "Firefox",
      "Terminal Fire Drill",
    ]);
  });

  it("offers no more than the limit", () => {
    expect(names(findApps(OFFERED, "", 2))).toStrictEqual(["Files", "Firefox"]);
  });
});
