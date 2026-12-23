import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import WorkPage, { metadata } from "./page";

test("is its own canonical page at the work host's root", () => {
  expect(metadata.alternates?.canonical).toBe("/");
  expect(String(metadata.metadataBase)).toBe(
    "https://work.domicile-desktop.com/",
  );
});

test("renders its heading before GitHub answers", () => {
  const html = renderToStaticMarkup(<WorkPage />);
  expect(html).toContain("Domicile");
  expect(html).toContain("Loading from GitHub");
});
