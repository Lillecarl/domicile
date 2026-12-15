import { expect, test } from "bun:test";

import { sectionsOf } from "./sections";

test("lists a page's second-level headings in order, with the ids they render with", () => {
  const source = [
    "# Title",
    "## The `<app>` element",
    "### Sizing",
    "## Sizing",
    "<!-- tab: React -->",
    "## Focus",
  ].join("\n\n");
  expect(sectionsOf(source)).toEqual([
    { id: "the-app-element", title: "The <app> element" },
    // The `###` above took `sizing`, so this one is numbered, as on GitHub.
    { id: "sizing-1", title: "Sizing" },
    { id: "focus", title: "Focus" },
  ]);
});

test("lists each section's third-level headings under it, when asked", () => {
  const source = [
    "# Release notes",
    "### Before any version",
    "## 1.4.0",
    "### Shader effects",
    "### Fixes",
    "#### Electron apps",
    "## 1.3.0",
    "### Fixes",
  ].join("\n\n");
  expect(sectionsOf(source, { subsections: true })).toEqual([
    {
      id: "140",
      subsections: [
        { id: "shader-effects", title: "Shader effects" },
        { id: "fixes", title: "Fixes" },
      ],
      title: "1.4.0",
    },
    {
      id: "130",
      // Numbered after the first `Fixes`, as `Markdown` renders it.
      subsections: [{ id: "fixes-1", title: "Fixes" }],
      title: "1.3.0",
    },
  ]);
});
