import { expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";

import { SiteHeader } from "./SiteHeader";

test("a second button stands beside the main one", () => {
  render(
    <SiteHeader
      action={{ href: "#quickstart", label: "Quickstart" }}
      brand="Domicile"
      links={[]}
      secondAction={{ href: "/docs/release-notes", label: "Release notes" }}
    />,
  );

  expect(screen.getByRole("link", { name: "Release notes" })).toHaveAttribute(
    "href",
    "/docs/release-notes",
  );
});
