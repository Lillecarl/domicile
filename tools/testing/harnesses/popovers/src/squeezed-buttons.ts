import type { Locator } from "playwright";

/**
 * Each button in `panel` whose label runs past its edges, such as one that
 * wraps, by its name. A pixel over is rounding, not a squeezed label.
 */
export const squeezedButtons = async (panel: Locator): Promise<string[]> => {
  const squeezed = await panel
    .getByRole("button")
    .evaluateAll((buttons) =>
      buttons
        .filter(
          (button) =>
            button.scrollHeight > button.clientHeight + 1 ||
            button.scrollWidth > button.clientWidth + 1,
        )
        .map(
          (button) =>
            button.getAttribute("aria-label") ??
            (button as HTMLElement).innerText,
        ),
    );
  return squeezed.map(
    (name) => `the "${name}" button is too narrow for its label`,
  );
};
