import { afterEach, beforeEach, expect, test } from "bun:test";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";

import { ThemeSwitch } from "./ThemeSwitch";
import { THEME_KEY } from "./theme-choice";

const reset = () => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
};
beforeEach(reset);
afterEach(reset);

const isLight = () => document.documentElement.dataset.theme === "light";

const pressed = () => screen.getByRole("button", { pressed: true }).textContent;

/** A system in light or dark mode, which `turn` changes. */
const systemIn = (light: boolean) => {
  const query = Object.assign(new EventTarget(), { matches: light });
  const turn = (next: boolean) => {
    query.matches = next;
    query.dispatchEvent(new Event("change"));
  };
  return { query, turn };
};

test("holds the page back until it has set the theme", () => {
  expect(renderToStaticMarkup(<ThemeSwitch />)).toContain("data-theme-unread");
  const { container } = render(<ThemeSwitch light={systemIn(true).query} />);
  expect(container.querySelector("[data-theme-unread]")).toBeNull();
  expect(isLight()).toBe(true);
});

test("follows the system until a theme is picked, and again once System is", async () => {
  const { query, turn } = systemIn(false);
  render(<ThemeSwitch light={query} />);
  expect(pressed()).toBe("System");
  act(() => turn(true));
  expect(isLight()).toBe(true);

  await userEvent.click(screen.getByRole("button", { name: "Dark" }));
  expect(isLight()).toBe(false);
  act(() => turn(false));
  act(() => turn(true));
  expect(isLight()).toBe(false);

  await userEvent.click(screen.getByRole("button", { name: "System" }));
  expect(isLight()).toBe(true);
});

test("remembers the pick", async () => {
  const { query } = systemIn(false);
  const { unmount } = render(<ThemeSwitch light={query} />);
  await userEvent.click(screen.getByRole("button", { name: "Light" }));
  unmount();
  render(<ThemeSwitch light={query} />);
  expect(pressed()).toBe("Light");
});

test("pressing the picked theme keeps it", async () => {
  render(<ThemeSwitch light={systemIn(false).query} />);
  const light = screen.getByRole("button", { name: "Light" });
  await userEvent.click(light);
  await userEvent.click(light);
  expect(pressed()).toBe("Light");
  expect(isLight()).toBe(true);
});

test("follows a pick made in another tab", () => {
  render(<ThemeSwitch light={systemIn(false).query} />);
  localStorage.setItem(THEME_KEY, "light");
  act(() => {
    dispatchEvent(new StorageEvent("storage", { key: THEME_KEY }));
  });
  expect(pressed()).toBe("Light");
  expect(isLight()).toBe(true);
});
