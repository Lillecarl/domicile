import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import ChapterPage from "./page";

test("opens a chapter's links outside its window on the desk", async () => {
  expect(
    renderToStaticMarkup(
      await ChapterPage({ params: Promise.resolve({ chapter: "build" }) }),
    ),
  ).toContain('<base target="_blank"/>');
});
