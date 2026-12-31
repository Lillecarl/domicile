import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

import { resolveHref } from "./links";
import {
  listsSubsections,
  PAGES,
  pageAt,
  productOf,
  REPO_ROOT,
  sectionsFor,
} from "./pages";
import { slugger } from "./slugger";
import { textOf } from "./text-of";

describe("the docs pages", () => {
  test("every page renders a file that exists", () => {
    expect(
      PAGES.filter((page) => !existsSync(join(REPO_ROOT, page.source))),
    ).toEqual([]);
  });

  test("no two pages share a route", () => {
    expect(new Set(PAGES.map((page) => page.slug)).size).toBe(PAGES.length);
  });
});

/** Whether `html` starts or ends a drawer, spelled as `Markdown` reads it. */
const isDrawer = (html: string): boolean =>
  /^(?:<details>\n<summary>[^<]+<\/summary>|<\/details>)$/.test(html);

describe("what the docs pages say", () => {
  const read = PAGES.map((page) => {
    const slug = slugger();
    const all = nodesIn(
      fromMarkdown(readFileSync(join(REPO_ROOT, page.source), "utf8"), {
        extensions: [gfm()],
        mdastExtensions: [gfmFromMarkdown()],
      }),
    );
    return {
      all,
      headings: new Set(
        all
          .filter((node) => node.type === "heading")
          .map((heading) => slug(textOf(heading))),
      ),
      page,
      route: `/docs/${page.slug}`,
    };
  });

  test("every link to a heading names one", () => {
    const headingsAt = new Map(
      read.map(({ headings, route }) => [route, headings]),
    );
    expect(
      read.flatMap(({ all, page, route }) =>
        all
          .filter((node) => node.type === "link")
          .filter(({ url }) => {
            const [to = "", anchor] = resolveHref(
              url,
              page.source,
              PAGES,
            ).split("#");
            const headings = headingsAt.get(to === "" ? route : to);
            return (
              anchor !== undefined &&
              headings !== undefined &&
              !headings.has(anchor)
            );
          })
          .map(({ url }) => `${page.source}: ${url}`),
      ),
    ).toEqual([]);
  });

  test("no page has raw HTML but drawers, as the site leaves the rest out", () => {
    expect(
      read.flatMap(({ all, page }) =>
        all
          .filter((node) => node.type === "html")
          .filter(({ value }) => !(value.startsWith("<!--") || isDrawer(value)))
          .map(({ value }) => `${page.source}: ${value}`),
      ),
    ).toEqual([]);
  });
});

/** `node` and all below it, in order. */
const nodesIn = (node: Nodes): Nodes[] => [
  node,
  ...("children" in node ? node.children.flatMap(nodesIn) : []),
];

describe("pageAt", () => {
  test("finds a page by its route's segments", () => {
    expect(pageAt(["manganese", "lock"])?.source).toBe(
      "docs/use/LOCK-AND-IDLE.md",
    );
  });

  test("nothing at a route no page has", () => {
    expect(pageAt(["manganese", "nope"])).toBeUndefined();
  });
});

describe("productOf", () => {
  test("is the product of the page's section", () => {
    expect(productOf("manganese/keys")).toBe("manganese");
    expect(productOf("shells/quickstart")).toBe("domicile");
  });

  test("throws for a route no page has", () => {
    expect(() => productOf("manganese/nope")).toThrow("/docs/manganese/nope");
  });
});

describe("sectionsFor", () => {
  test("is only that product's sections", () => {
    expect(
      sectionsFor("domicile").every(
        (section) => section.product === "domicile",
      ),
    ).toBe(true);
    expect(sectionsFor("manganese").map((section) => section.title)).toContain(
      "Get started",
    );
  });
});

test("only release notes list subsections in their contents", () => {
  expect(
    PAGES.filter((page) => listsSubsections(page)).map((page) => page.slug),
  ).toEqual(["manganese/release-notes", "release-notes"]);
});
