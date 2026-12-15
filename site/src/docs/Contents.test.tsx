import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { Contents } from "./Contents";

test("links each section to its heading, under a landmark of its own", () => {
  const html = renderToStaticMarkup(
    <Contents
      sections={[
        { id: "focus", title: "Focus" },
        { id: "new-windows", title: "New windows" },
      ]}
    />,
  );
  expect(html).toMatch(/^<nav aria-label="On this page"/);
  expect(
    [...html.matchAll(/<a[^>]* href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(
      ([, href, title]) => [href, title],
    ),
  ).toEqual([
    ["#focus", "Focus"],
    ["#new-windows", "New windows"],
  ]);
});

test("lists the first section's subsections before a script runs, and no other's", () => {
  const html = renderToStaticMarkup(
    <Contents
      sections={[
        {
          id: "140",
          subsections: [{ id: "shader-effects", title: "Shader effects" }],
          title: "1.4.0",
        },
        {
          id: "130",
          subsections: [{ id: "fixes", title: "Fixes" }],
          title: "1.3.0",
        },
      ]}
    />,
  );
  expect(
    [...html.matchAll(/<a[^>]* href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(
      ([, href]) => href,
    ),
  ).toEqual(["#140", "#shader-effects", "#130"]);
  expect(html).toContain('aria-current="location" class');
});
