import { expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { DesktopMenu, desktopMenu } from "./DesktopMenu";

test("a showcase desktop's menu offers every desktop, and leaving", () => {
  let left = false;
  const menu = desktopMenu("atlas", () => {
    left = true;
  });

  const [desktops = [], [leave] = []] = menu.groups;
  expect(menu.name).toBe("Switch desktop");
  expect(desktops.map(({ checked, label }) => [label, checked])).toEqual([
    ["Manganese", false],
    ["Stipple", false],
    ["Nightjar", false],
    ["Atlas", true],
  ]);
  leave?.run();
  expect(left).toBe(true);
});

test("Manganese's menu opens on the desktop running, and Escape closes it", async () => {
  render(<DesktopMenu current="manganese" onLeave={() => undefined} />);

  await userEvent.click(screen.getByRole("button", { name: "Switch desktop" }));

  expect(
    screen.getAllByRole("menuitemradio").map((item) => item.textContent),
  ).toEqual(["Manganese", "Stipple", "Nightjar", "Atlas"]);
  expect(
    screen.getByRole("menuitemradio", { name: "Manganese" }),
  ).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.getByRole("button", { name: "Switch desktop" })).toHaveFocus();
});

test("pressing Switch desktop again closes the menu", async () => {
  render(<DesktopMenu current="manganese" onLeave={() => undefined} />);
  const button = screen.getByRole("button", { name: "Switch desktop" });

  await userEvent.click(button);
  await userEvent.click(button);

  expect(screen.queryByRole("menu")).toBeNull();
});

test("Manganese's menu leaves the desktop too", async () => {
  let left = false;
  render(
    <DesktopMenu
      current="manganese"
      onLeave={() => {
        left = true;
      }}
    />,
  );

  await userEvent.click(screen.getByRole("button", { name: "Switch desktop" }));
  await userEvent.click(
    screen.getByRole("menuitem", { name: "Leave the desktop" }),
  );

  expect(left).toBe(true);
});
