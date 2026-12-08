import { describe, expect, it } from "bun:test";

import { runManganese } from "./index";

describe("runManganese", () => {
  it("refuses a bookmark that is not a web address", () => {
    expect(() =>
      runManganese({
        applications: { bookmarks: [{ name: "Mail", url: "mail.example" }] },
      }),
    ).toThrow("http or https");
  });

  it("refuses a wallpaper that is not a web address", () => {
    expect(() => runManganese({ wallpapers: { dark: ["night.jpg"] } })).toThrow(
      "http or https",
    );
  });

  it("refuses a theme that names no token", () => {
    expect(() =>
      runManganese({
        // @ts-expect-error `backgrund` is no token.
        theme: { colors: { backgrund: "#000000" } },
      }),
    ).toThrow("theme.colors.backgrund: no such token");
    expect(() =>
      runManganese({
        theme: { colors: { background: "{colors.nope}" } },
      }),
    ).toThrow('theme.colors.background: "{colors.nope}" names no token');
  });

  it("refuses a floating rule that names nothing", () => {
    expect(() => runManganese({ floating: [{}] })).toThrow(
      "names an app, a title or both",
    );
  });
});
