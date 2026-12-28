import { describe, expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AddressMenu } from "./AddressMenu";

/** Opens the menu over a field with `example` selected in its address. */
const openMenu = () => {
  const ran: unknown[][] = [];
  render(<input aria-label="Address" defaultValue="https://example.com" />);
  const field = screen.getByRole<HTMLInputElement>("textbox");
  field.setSelectionRange(8, 15);
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      ran.push([document.activeElement === field, name, ...args]);
    };
  render(
    <AddressMenu
      asked={{ at: { x: 10, y: 20 }, copied: "docs", field }}
      edit={{
        copy: record("copy"),
        cut: record("cut"),
        paste: record("paste"),
      }}
      onClose={() => undefined}
      onPasteAndGo={() => undefined}
    />,
  );
  return { field, ran };
};

const choose = async (name: string) => {
  await userEvent.click(await screen.findByRole("menuitem", { name }));
};

describe("AddressMenu", () => {
  it.each([
    ["Cut", "cut"],
    ["Copy", "copy"],
    ["Paste", "paste", "docs"],
  ])("runs %s in the field, on what was selected", async (name, ...command) => {
    const { field, ran } = openMenu();

    await choose(name);

    expect(ran).toStrictEqual([[true, ...command]]);
    expect([field.selectionStart, field.selectionEnd]).toStrictEqual([8, 15]);
  });

  it("selects all of the address", async () => {
    const { field } = openMenu();

    await choose("Select all");

    expect([field.selectionStart, field.selectionEnd]).toStrictEqual([0, 19]);
  });
});
