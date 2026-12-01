import { describe, expect, it } from "bun:test";
import {
  fakeDesktop,
  installedApp,
} from "@domicile-desktop/system-apps/fake-desktop";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { OpenWith } from "./OpenWith";

const FILE = "/home/me/Notes/today.txt";

const app = (name: string) =>
  installedApp(`${name.toLowerCase()}.desktop`, name, {
    mimeTypes: ["text/plain"],
  });

/** A desktop with two text applications, the pager the default. */
const desktop = () =>
  fakeDesktop(
    {},
    // The icons its choices are drawn with come from the data directories.
    () => ({
      code: 0,
      stderr: "",
      stdout: "HOME=/home/me\0XDG_DATA_DIRS=/share\0",
    }),
    undefined,
    {
      defaults: { "text/plain": ["pager.desktop"] },
      installed: [app("Editor"), app("Pager")],
      openers: {
        "Notes/today.txt": {
          contentType: "text/plain",
          openers: [
            { app: app("Pager"), command: ["pager", FILE] },
            { app: app("Editor"), command: ["editor", FILE] },
          ],
        },
      },
    },
  );

/** What the dialog answered: an argv, or `undefined` when closed. */
const answered = (): Promise<readonly string[] | undefined> =>
  new Promise((resolve) => {
    render(
      <OpenWith
        domicile={desktop()}
        onClose={() => {
          resolve(undefined);
        }}
        onOpen={resolve}
        path="Notes/today.txt"
        screen={undefined}
      />,
    );
  });

describe("OpenWith", () => {
  it("offers what opens the file, the default picked", async () => {
    const answer = answered();
    await screen.findByRole("option", { name: "Pager", selected: true });

    expect(
      screen.getByRole("dialog", { name: "Choose an app to open today.txt" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(await answer).toStrictEqual(["pager", "/home/me/Notes/today.txt"]);
  });

  it("runs the application picked with the file", async () => {
    const answer = answered();
    await userEvent.dblClick(
      await screen.findByRole("option", { name: "Editor" }),
    );

    expect(await answer).toStrictEqual(["editor", "/home/me/Notes/today.txt"]);
  });

  it("closes on Cancel", async () => {
    const answer = answered();
    await screen.findByRole("option", { name: "Editor" });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await answer).toBeUndefined();
  });
});
