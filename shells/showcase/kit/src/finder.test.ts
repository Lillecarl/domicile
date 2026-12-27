import { describe, expect, it } from "bun:test";
import type { InstalledApp } from "@domicile-desktop/sdk/system";

import { FoundKind, found } from "./finder";

const app = (name: string): InstalledApp => ({
  command: [name.toLowerCase()],
  comment: undefined,
  genericName: undefined,
  icon: undefined,
  id: `${name}.desktop`,
  keywords: [],
  mimeTypes: [],
  name,
  noDisplay: false,
  origin: undefined,
  preview: undefined,
  terminal: false,
  windowClass: undefined,
});

const APPS = [app("Files"), app("Firefox"), app("Maps")];
const WINDOWS = [
  { id: "app:1", isPrivate: false, title: "map.svg - Inkscape" },
  { id: "page:2", isPrivate: true, title: "The news" },
];

const labels = (query: string) =>
  found(query, APPS, WINDOWS).map(({ kind, label }) => [kind, label]);

describe("found", () => {
  it("is every application for no words", () => {
    expect(labels("").map(([, label]) => label)).toEqual([
      "Files",
      "Firefox",
      "Maps",
    ]);
  });

  it("is what matches, then the web", () => {
    expect(labels("map")).toEqual([
      [FoundKind.App, "Maps"],
      [FoundKind.Window, "map.svg - Inkscape"],
      [FoundKind.Web, "Search the web for map"],
    ]);
  });

  it("goes to an address first", () => {
    expect(labels("nixos.org")[0]).toEqual([FoundKind.Web, "Go to nixos.org"]);
  });
});
