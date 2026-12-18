import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const FONTS = import.meta.dir;
const css = readFileSync(path.join(FONTS, "inter.css"), "utf8");

// Blink sets up every face of a family the first time text uses a new weight
// or size, whichever script the text is in: one face per script subset made
// the overview's first open lay out its labels' weights 7 times over.
describe("inter.css", () => {
  it("draws Inter from one face", () => {
    expect(css.match(/@font-face/g)).toHaveLength(1);
  });

  it("covers every script in that face", () => {
    expect(css).not.toContain("unicode-range");
  });

  it("names a file it ships", () => {
    const [, file] = /url\(\.\/([^)]+)\)/.exec(css) ?? [];
    expect(file).toBeDefined();
    expect(existsSync(path.join(FONTS, `${file}`))).toBe(true);
  });
});
