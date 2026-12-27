"use client";

import { ToggleGroup } from "@domicile-desktop/sdk-component-library/ToggleGroup";
import { applyTheme } from "@domicile-desktop/sdk-component-library/theme-core";
import { useEffect, useState } from "react";

import type { ThemeChoice } from "./theme-choice";
import { LIGHT_QUERY, storedChoice, THEME_KEY } from "./theme-choice";

type Props = {
  /** Test seam for the `(prefers-color-scheme: light)` query. */
  light?: LightQuery | undefined;
};

type LightQuery = Pick<
  MediaQueryList,
  "addEventListener" | "matches" | "removeEventListener"
>;

/**
 * Picks the page's theme: the system's, light or dark.
 *
 * The server can't know the theme, so `data-theme-unread` keeps the page
 * hidden until this has set it (`panda.config.ts`).
 */
export const ThemeSwitch = ({ light }: Props) => {
  const [choice, setChoice] = useState<ThemeChoice>();
  useEffect(() => {
    const query = light ?? matchMedia(LIGHT_QUERY);
    const follow = () => {
      const stored = storedChoice();
      setChoice(stored);
      paint(stored, query);
    };
    follow();
    query.addEventListener("change", follow);
    // A pick made in another tab.
    addEventListener("storage", follow);
    return () => {
      query.removeEventListener("change", follow);
      removeEventListener("storage", follow);
    };
  }, [light]);
  return (
    <ToggleGroup
      data-theme-unread={choice === undefined ? "" : undefined}
      label="Theme"
      onValueChange={(picked) => {
        // Pressing the picked theme again keeps it.
        if (picked !== undefined) {
          localStorage.setItem(THEME_KEY, picked);
          setChoice(picked);
          paint(picked, light ?? matchMedia(LIGHT_QUERY));
        }
      }}
      options={OPTIONS}
      value={choice}
    />
  );
};

const OPTIONS = [
  { label: "System", value: "system" },
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
] as const;

const paint = (choice: ThemeChoice, light: LightQuery) => {
  const system = light.matches ? "light" : "dark";
  applyTheme(choice === "system" ? system : choice);
};
