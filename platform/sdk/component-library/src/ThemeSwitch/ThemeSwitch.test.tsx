import { beforeEach, describe, expect, it, mock } from "bun:test";
import { restOn } from "@domicile-desktop/test-support/rest-on";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { standaloneThemeSource } from "./standalone-theme-source";
import { ThemeProvider } from "./ThemeProvider";
import { ThemeSwitch } from "./ThemeSwitch";
import { OTHER_THEME, THEMES } from "./theme-core";

describe(ThemeSwitch, () => {
  describe("rendering (theme injected)", () => {
    it("exposes the theme via a data attribute", () => {
      // Not `data-theme`, which would make the preset style the toggle's
      // descendants as light.
      render(
        <ThemeSwitch
          useTheme={() => ({
            flip: () => undefined,
            flipping: false,
            painted: "dark",
            theme: "dark",
          })}
        />,
      );
      expect(screen.getByRole("button").getAttribute("data-theme-mode")).toBe(
        "dark",
      );
    });

    it("uses a theme-specific name that names the other one, also on hover", async () => {
      render(
        <ThemeSwitch
          useTheme={() => ({
            flip: () => undefined,
            flipping: false,
            painted: "light",
            theme: "light",
          })}
        />,
      );
      await restOn(
        screen.getByRole("button", { name: "Light theme — click for dark" }),
      );
      expect(screen.getByRole("tooltip")).toHaveTextContent(
        "Light theme — click for dark",
      );
    });

    it("calls the context's flip when clicked", async () => {
      const flip = mock();
      render(
        <ThemeSwitch
          useTheme={() => ({
            flip,
            flipping: false,
            painted: "dark",
            theme: "dark",
          })}
        />,
      );
      await userEvent.click(screen.getByRole("button"));
      expect(flip).toHaveBeenCalledTimes(1);
    });
  });

  describe("wired to a real provider", () => {
    beforeEach(() => {
      document.documentElement.removeAttribute("data-theme");
    });

    it("renders the theme the desk is on with no props", () => {
      render(
        <ThemeProvider source={standaloneThemeSource("light")}>
          <ThemeSwitch />
        </ThemeProvider>,
      );
      expect(screen.getByRole("button")).toHaveAttribute(
        "data-theme-mode",
        "light",
      );
    });

    it("flips through the provider when clicked", async () => {
      render(
        <ThemeProvider source={standaloneThemeSource("dark")}>
          <ThemeSwitch />
        </ThemeProvider>,
      );
      const button = screen.getByRole("button");
      await userEvent.click(button);
      // Committed after the async wipe, once the source reports the change.
      await waitFor(() => {
        expect(button).toHaveAttribute("data-theme-mode", "light");
      });
    });

    it("throws when rendered without a provider", () => {
      const Bare = () => <ThemeSwitch />;
      expect(() => render(<Bare />)).toThrow(
        "must be used within a <ThemeProvider>",
      );
    });
  });

  describe("OTHER_THEME", () => {
    it("takes every theme to the only other one", () => {
      // Flipping assumes exactly two themes. See `theme-core.ts`.
      for (const theme of THEMES) {
        expect(OTHER_THEME[theme]).not.toBe(theme);
        expect(OTHER_THEME[OTHER_THEME[theme]]).toBe(theme);
      }
    });
  });
});
