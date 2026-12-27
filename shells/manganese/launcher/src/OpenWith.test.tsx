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

const DRAWING = "/home/me/Art/drawing.kra";

/**
 * A desktop with two text applications, the pager the default, and a drawing
 * neither opens, which offers both.
 */
const desktop = () =>
  fakeDesktop({}, opened, undefined, {
    defaults: { "text/plain": ["pager.desktop"] },
    installed: [app("Editor"), app("Pager")],
    openers: {
      "Art/drawing.kra": {
        contentType: "application/x-krita",
        openers: [
          { app: app("Editor"), command: ["editor", DRAWING] },
          { app: app("Pager"), command: ["pager", DRAWING] },
        ],
      },
      "Notes/today.txt": {
        contentType: "text/plain",
        openers: [
          { app: app("Pager"), command: ["pager", FILE] },
          { app: app("Editor"), command: ["editor", FILE] },
        ],
      },
    },
  });

/** What `domicile open --which` answers: the pager, but nothing for `.kra`. */
const opened = (argv: readonly string[]) =>
  argv.at(-1)?.endsWith(".kra") === true
    ? { code: 1, stderr: "", stdout: "" }
    : { code: 0, stderr: "", stdout: "pager.desktop\n" };

/** What the dialog answered: an argv, or `undefined` when closed. */
const answered = (
  path = "Notes/today.txt",
): Promise<readonly string[] | undefined> =>
  new Promise((resolve) => {
    render(
      <OpenWith
        domicile={desktop()}
        onClose={() => {
          resolve(undefined);
        }}
        onOpen={resolve}
        path={path}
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

  it("says when no app is set up for the file, and filters every app", async () => {
    const answer = answered("Art/drawing.kra");

    expect(
      await screen.findByText(
        "No app is set up for .kra files. Pick any app to try.",
      ),
    ).toBeVisible();
    await userEvent.type(
      screen.getByRole("combobox", { name: "Filter apps" }),
      "pag{Enter}",
    );
    expect(await answer).toStrictEqual(["pager", DRAWING]);
  });

  it("neither explains nor filters the apps that open the file", async () => {
    const answer = answered();
    await screen.findByRole("option", { name: "Pager" });

    expect(screen.queryByText(/No app is set up/)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await answer).toBeUndefined();
  });

  it("shows nothing until it has read what opens the file", async () => {
    const answer = answered();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(
      await screen.findByRole("button", { name: "Cancel" }),
    );
    expect(await answer).toBeUndefined();
  });

  it("starts over for another file, as one asked about over it", async () => {
    const props = {
      domicile: desktop(),
      onClose: () => undefined,
      onOpen: () => undefined,
      screen: undefined,
    };
    const { rerender } = render(<OpenWith {...props} path="Art/drawing.kra" />);
    await userEvent.type(
      await screen.findByRole("combobox", { name: "Filter apps" }),
      "edit",
    );
    rerender(<OpenWith {...props} path="Notes/today.txt" />);

    // The drawing's apps would open the drawing.
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    expect(
      await screen.findByRole("option", { name: "Pager", selected: true }),
    ).toBeInTheDocument();
  });

  it("says when the file can't be read, and closes", async () => {
    const answer = answered("Notes/gone.txt");

    expect(
      await screen.findByRole("dialog", { name: "Can’t open gone.txt" }),
    ).toHaveTextContent("It may have been moved or deleted.");
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(await answer).toBeUndefined();
  });

  it("closes on Cancel", async () => {
    const answer = answered();
    await screen.findByRole("option", { name: "Editor" });
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await answer).toBeUndefined();
  });
});
