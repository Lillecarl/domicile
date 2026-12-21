import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import WorkPage, { metadata } from "./page";

test("is its own canonical page", () => {
  expect(metadata.alternates?.canonical).toBe("/work");
});

test("renders its heading before GitHub answers", () => {
  const html = renderToStaticMarkup(<WorkPage />);
  expect(html).toContain("Work in progress");
  expect(html).toContain("Loading from GitHub");
});
