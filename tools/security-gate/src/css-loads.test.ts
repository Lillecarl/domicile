import { describe, expect, it } from "bun:test";
import { cssLoads, HOLE } from "./css-loads";

const addresses = (css: string): string[] =>
  cssLoads(css).loads.map(({ address }) => address);
const unpinned = (css: string): number => cssLoads(css).unpinned.length;

describe("cssLoads", () => {
  it("reads each address a style sheet loads, as the browser decodes it", () => {
    expect(
      addresses(`a { background: url(//evil.com/a) }
b { background: U\\72L( "https\\3a //evil.com/b" ) }
@\\69mport "c.css";
@import url(d.css) screen;
e { background: image-set("f.png" 1x type("image/png"), url(g.png) 2x) }
h { src: url(i.woff2) format("woff2"); content: "not loaded" }
/* url(//in.a/comment) */`),
    ).toEqual([
      "//evil.com/a",
      "https://evil.com/b",
      "c.css",
      "d.css",
      "f.png",
      "g.png",
      "i.woff2",
    ]);
  });

  it("reads a number before a name as one dimension, not a function", () => {
    expect(addresses("a { width: 1url(//evil.com/a) }")).toEqual([]);
  });

  it("reads a url or string the text ends in as the browser closes it", () => {
    expect(addresses("a { background: url(//evil.com/a")).toEqual([
      `//evil.com/a${HOLE}`,
    ]);
    expect(addresses('a { background: url("//evil.com/b')).toEqual([
      `//evil.com/b${HOLE}`,
    ]);
    expect(addresses(`a { background: ${HOLE}url(//evil.com/c) }`)).toEqual([
      "//evil.com/c",
    ]);
  });

  it("calls a load unpinned when the text doesn't hold its address", () => {
    for (const css of [
      "a { background: url(x y) }",
      "a { background: image-set(var(--u)) }",
      "a { background: attr(data-u type(<url>)) }",
      "a { background: attr(data-u url) }",
      'a { background: image-set("',
    ]) {
      expect(unpinned(css)).toBeGreaterThan(0);
    }
    expect(unpinned('a { content: "x" attr(data-x) }')).toBe(0);
  });
});
