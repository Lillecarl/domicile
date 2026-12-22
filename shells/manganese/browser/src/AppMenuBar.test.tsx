import { describe, expect, it } from "bun:test";
import { appMenu } from "@domicile-desktop/sdk/app-menu";
import { spyOnConsoleError } from "@domicile-desktop/test-support/console-error";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

import { AppMenuBar } from "./AppMenuBar";

/** An entry as the engine lists it, with Electron's defaults. */
const entry = (fields: object) => ({
  checked: false,
  enabled: true,
  type: "normal",
  visible: true,
  ...fields,
});

/** A View menu with a check box, two radio items and a submenu. */
const viewMenu = ({ dark = false } = {}) =>
  appMenu(
    JSON.stringify([
      entry({
        id: 1,
        label: "View",
        submenu: [
          entry({ checked: true, id: 2, label: "Sidebar", type: "checkbox" }),
          entry({ checked: !dark, id: 3, label: "Light", type: "radio" }),
          entry({ checked: dark, id: 4, label: "Dark", type: "radio" }),
          entry({
            id: 5,
            label: "Zoom",
            submenu: [entry({ id: 6, label: "Zoom in" })],
            type: "submenu",
          }),
        ],
        type: "submenu",
      }),
    ]),
  );

type Props = { chosen: number[]; dark?: boolean };

const Bar = ({ chosen, dark = false }: Props) => {
  const [open, setOpen] = useState<number | undefined>(undefined);
  return (
    <AppMenuBar
      entries={viewMenu({ dark })}
      onChoose={(id) => {
        chosen.push(id);
      }}
      onOpen={setOpen}
      open={open}
    />
  );
};

/** The View menu, opened, and the entries chosen from it. */
const opened = async () => {
  const chosen: number[] = [];
  const { rerender } = render(<Bar chosen={chosen} />);
  await userEvent.click(screen.getByRole("menuitem", { name: "View" }));
  await screen.findByRole("menu", { name: "View" });
  return {
    chosen,
    turnDark: () => {
      rerender(<Bar chosen={chosen} dark />);
    },
  };
};

describe("AppMenuBar", () => {
  it("shows which check box and radio item the app has on", async () => {
    await opened();

    expect(
      screen.getByRole("menuitemcheckbox", { name: "Sidebar" }),
    ).toBeChecked();
    expect(screen.getByRole("menuitemradio", { name: "Light" })).toBeChecked();
    expect(
      screen.getByRole("menuitemradio", { name: "Dark" }),
    ).not.toBeChecked();
  });

  it.each([
    ["menuitemcheckbox", "Sidebar", 2],
    ["menuitemradio", "Light", 3],
    ["menuitemradio", "Dark", 4],
  ])("tells the app when its %s %s is chosen", async (role, name, id) => {
    const { chosen } = await opened();

    await userEvent.click(screen.getByRole(role, { name }));

    expect(chosen).toStrictEqual([id]);
  });

  it("follows the app switching radio items while the menu is open", async () => {
    const errors = spyOnConsoleError();
    try {
      const { turnDark } = await opened();

      turnDark();

      expect(screen.getByRole("menuitemradio", { name: "Dark" })).toBeChecked();
      expect(
        screen.getByRole("menuitemradio", { name: "Light" }),
      ).not.toBeChecked();
      expect(errors.mock.calls).toStrictEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it("opens a submenu and chooses from it", async () => {
    const { chosen } = await opened();

    await userEvent.click(screen.getByRole("menuitem", { name: "Zoom" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Zoom in" }),
    );

    expect(chosen).toStrictEqual([6]);
  });
});
