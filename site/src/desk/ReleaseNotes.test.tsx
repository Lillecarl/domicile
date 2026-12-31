import { expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";

import { ReleaseNotesLink, releaseNotesMenu } from "./ReleaseNotes";

test("Manganese's bar links to Domicile's release notes", () => {
  render(<ReleaseNotesLink />);

  expect(screen.getByRole("link", { name: "Release notes" })).toHaveAttribute(
    "href",
    "/docs/release-notes",
  );
});

test("a showcase desktop's menu opens Domicile's notes or Manganese's", () => {
  const went: string[] = [];
  const menu = releaseNotesMenu((path) => went.push(path));

  const [notes = []] = menu.groups;
  expect(menu.name).toBe("Release notes");
  expect(notes.map(({ label }) => label)).toEqual(["Domicile", "Manganese"]);
  for (const { run } of notes) {
    run();
  }
  expect(went).toEqual([
    "/docs/release-notes",
    "/docs/manganese/release-notes",
  ]);
});
