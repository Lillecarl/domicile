import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { pageAt } from "../docs/pages";
import { CHAPTERS } from "../home/chapter-list";
import { BuiltOnDomicile } from "./BuiltOnDomicile";
import { DOCS } from "./docs";

describe("manganese's docs links", () => {
  test("each /docs link is a page", () => {
    const routes = DOCS.flatMap((column) => column.links)
      .map((link) => link.href)
      .filter((href) => href.startsWith("/docs/"))
      .map((href) => href.slice("/docs/".length).split("#")[0] ?? "");
    expect(
      routes.filter((route) => pageAt(route.split("/")) === undefined),
    ).toEqual([]);
  });
});

test("the link to the homepage goes to one of its chapters", () => {
  const slug = /href="\/#([^"]+)"/.exec(
    renderToStaticMarkup(BuiltOnDomicile()),
  )?.[1];
  expect(CHAPTERS.map((chapter) => chapter.slug)).toContain(slug ?? "no link");
});
