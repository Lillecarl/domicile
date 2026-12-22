import type { Locator, Page } from "playwright";
import type { ResizingDialog } from "./dialogs";
import { squeezedButtons } from "./squeezed-buttons";

/** How far through each animation the dialog is measured. */
const MOMENTS = [0, 0.1, 0.25, 0.5, 0.75];

/**
 * Why `dialog`, open on `page`, doesn't hold its contents: a button is too
 * narrow for its label, text is cut off, or, part way through a press's
 * change of height, its contents run over its footer or edge, or its height
 * jumps. `settled` waits for every animation to end.
 */
export const dialogProblems = async (
  page: Page,
  { presses }: ResizingDialog,
  settled: (page: Page) => Promise<unknown>,
): Promise<string[]> => {
  const panel = page.locator("[role=dialog][data-open]");
  await panel.waitFor();
  await settled(page);
  const problems = await restProblems(panel, "opened");
  for (const name of presses) {
    const start = new RegExp(`^${name}`, "u");
    const control = page
      .getByRole("button", { name: start })
      .or(page.getByRole("radio", { name: start }));
    const { from, moments } = await momentsAfterPressing(control);
    await settled(page);
    const to = await panel.evaluate((root: HTMLElement) => root.offsetHeight);
    problems.push(
      ...moments.flatMap(({ at, over }) =>
        over > 1
          ? [
              `pressing ${name}, its contents run ${px(over)} over its footer or edge ${(at * 100).toString()}% of the way`,
            ]
          : [],
      ),
      ...heightProblems(
        name,
        from,
        moments.map(({ height }) => height),
        to,
      ),
      ...(await restProblems(panel, `with ${name} pressed`)),
    );
  }
  return problems;
};

/** What doesn't fit in `panel` at rest, `when`. */
const restProblems = async (
  panel: Locator,
  when: string,
): Promise<string[]> => [
  ...(await squeezedButtons(panel)).map((problem) => `${when}, ${problem}`),
  ...(await cutOff(panel)).map((text) => `${when}, "${text}" is cut off`),
];

/** The text of each part of `panel` that ends in an ellipsis. */
const cutOff = (panel: Locator): Promise<string[]> =>
  panel.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>("*")]
      .filter(
        (element) =>
          getComputedStyle(element).textOverflow === "ellipsis" &&
          element.scrollWidth > element.clientWidth,
      )
      .map((element) => element.innerText),
  );

/** Why going `from` one height `to` another through `between` is no ease. */
const heightProblems = (
  name: string,
  from: number,
  between: readonly number[],
  to: number,
): string[] => {
  if (Math.abs(to - from) <= 1) {
    return [`pressing ${name} did not change its height from ${px(from)}`];
  } else {
    const [low, high] = [Math.min(from, to) + 1, Math.max(from, to) - 1];
    return between.some((height) => height > low && height < high)
      ? []
      : [`pressing ${name}, its height jumps from ${px(from)} to ${px(to)}`];
  }
};

/**
 * Presses `control` and measures its dialog at each of {@link MOMENTS}, with
 * its animations held there, so a slow machine measures the same ones. `over`
 * is the most any part shows past the footer's top, or the footer past the
 * dialog's bottom.
 */
const momentsAfterPressing = (control: Locator) =>
  control.evaluate(async (pressed: HTMLElement, moments) => {
    const panel = pressed.closest<HTMLElement>("[role=dialog]");
    const footer = panel?.querySelector(":scope > footer");
    if (panel === null || footer === null || footer === undefined) {
      throw new Error("test-harness-popovers: the control is in no dialog");
    }
    /** The bottom of what shows of `element`, inside what clips it. */
    const shownBottom = (element: Element): number => {
      const { bottom, height, top } = element.getBoundingClientRect();
      const clips: number[] = [];
      for (
        let around = element.parentElement;
        around !== null && around !== panel;
        around = around.parentElement
      ) {
        if (getComputedStyle(around).overflowY !== "visible") {
          clips.push(around.getBoundingClientRect().bottom);
        }
      }
      const shown = Math.min(bottom, ...clips);
      return height === 0 || shown <= top ? Number.NEGATIVE_INFINITY : shown;
    };
    const parts = () =>
      [...panel.querySelectorAll("*")].filter(
        (element) => element !== footer && !footer.contains(element),
      );
    const from = panel.offsetHeight;
    pressed.click();
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
    return {
      from,
      moments: moments.map((at) => {
        const animations = panel.getAnimations({ subtree: true });
        for (const animation of animations) {
          animation.pause();
          animation.currentTime =
            at * Number(animation.effect?.getComputedTiming().endTime);
        }
        const footerBox = footer.getBoundingClientRect();
        const measured = {
          at,
          height: panel.offsetHeight,
          over: Math.max(
            footerBox.bottom - panel.getBoundingClientRect().bottom,
            ...parts().map((part) => shownBottom(part) - footerBox.top),
          ),
        };
        for (const animation of animations) {
          animation.play();
        }
        return measured;
      }),
    };
  }, MOMENTS);

const px = (value: number) => `${Math.round(value).toString()}px`;
