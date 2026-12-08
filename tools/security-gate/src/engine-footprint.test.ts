import { describe, expect, it } from "bun:test";

import { engineFootprintFindings } from "./engine-footprint";

const patch = (...files: readonly string[]) =>
  files
    .map(
      (file) =>
        `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n`,
    )
    .join("");

const flagged = (
  files: readonly { path: string; before?: string; after?: string }[],
) =>
  engineFootprintFindings(files, [
    "ui/ozone/platform/wayland",
    "services/network/p2p",
  ]).map((f) => `${f.rule} ${f.path}`);

describe("engineFootprintFindings", () => {
  const series = "platform/core/engine/patches";

  it("passes a patch that edits only directories the series already edits", () => {
    expect(
      flagged([
        {
          after: patch("ui/ozone/platform/wayland/a.cc"),
          path: `${series}/0300-a.patch`,
        },
      ]),
    ).toEqual([]);
  });

  it("flags a patch that edits a new directory", () => {
    expect(
      flagged([
        {
          after: patch(
            "ui/ozone/platform/wayland/a.cc",
            "chrome/browser/x/y.cc",
          ),
          path: `${series}/0301-b.patch`,
        },
      ]),
    ).toEqual(["engine-footprint platform/core/engine/patches/0301-b.patch"]);
  });

  it("flags a patch that edits network code, even in a directory the series edits", () => {
    expect(
      flagged([
        {
          after: patch("services/network/p2p/socket_manager.cc"),
          before: "",
          path: `${series}/0302-c.patch`,
        },
      ]),
    ).toEqual(["engine-network platform/core/engine/patches/0302-c.patch"]);
  });

  it("reads only the series' patches", () => {
    expect(
      flagged([{ after: patch("net/x.cc"), path: "docs/example.patch" }]),
    ).toEqual([]);
  });
});
