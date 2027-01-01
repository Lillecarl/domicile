// Opens each crowded bar popover from the built Storybook, in Chromium through
// Playwright, on a small screen. Fails a popover that runs off the screen,
// covers the bar or stands taller than {@link SCREEN_SHARE} of the screen, whose last row can't be scrolled into view, that scrolls sideways, whose
// buttons are too narrow for their labels, whose drawer's height jumps as it
// opens or shuts or that falls behind its drawer, that moves when put in
// another state and back, that shows a scrollbar while growing to a height
// that fits, that or a control in it has no name for a screen reader or an
// agent, that drops the focus or shows no sign of it, or whose page reports an
// error, such as a ResizeObserver loop. Then opens each dialog whose contents
// change height, and fails one that cuts off text or whose contents run over
// its footer or edge on the way. Then draws an address bar in small windows, and
// fails one that cuts off its site.
// See the package README.
//
//   bun src/harness.ts [--chromium <path>] [<crowd, dialog or bar>...]

import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  launched,
  named,
  said,
  served,
  storyUrl,
} from "@domicile-desktop/test-harness-stories/harness";
import type { Browser, Locator, Page } from "playwright";

import type { Crowd } from "./crowd";
import { CROWDS } from "./crowds";
import { dialogProblems } from "./dialog-problems";
import type { ResizingDialog } from "./dialogs";
import { DIALOGS } from "./dialogs";
import type { NarrowBar } from "./narrow-bars";
import { NARROW_BARS } from "./narrow-bars";
import { squeezedButtons } from "./squeezed-buttons";

/** A small laptop's screen, at the top left of the desk. */
const SCREEN = { height: 600, width: 1024 };

/** The desk: the laptop beside a 2560x1440 monitor. */
const DESK = { height: 1440, width: SCREEN.width + 2560 };

/** The most of the screen's height a panel may take. */
const SCREEN_SHARE = 0.6;

/** Longer than any panel takes to open. */
const SETTLE_TIMEOUT_MS = 10_000;

/** Longer than a row takes to arrive. */
const ARRIVE_MS = 1500;

/** Longer than every row takes to leave a panel and its height to follow. */
const SHRINK_MS = 4000;

/** Longer than a drawer takes to open or shut. */
const DRAWER_MS = 1500;

const STORYBOOK = resolve(import.meta.dir, "../storybook-static");

const main = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { chromium: { type: "string" } },
  });
  const scenes =
    positionals.length === 0 ? SCENES : positionals.map(sceneNamed);
  const browser = await launched({
    executablePath: values.chromium,
    harness: "test-harness-popovers",
    options: { ignoreDefaultArgs: SHOWN },
    variable: "DOMICILE_POPOVER_CHROMIUM",
  });
  // Said at once, so a check that fails on a closed page says why it closed.
  browser.on("disconnected", () => {
    said("test-harness-popovers: the browser went away");
  });
  const server = served(STORYBOOK);
  const verdicts: boolean[] = [];
  for (const scene of scenes) {
    verdicts.push(await scene.check(browser, server.url));
  }
  await server.stop();
  await browser.close();
  process.exit(verdicts.every(Boolean) ? 0 : 1);
};

/** Playwright's flag hiding scrollbars, left out so the harness sees them. */
const SHOWN = ["--hide-scrollbars"];

/** A crowd, dialog or bar, and how its verdict is reached. */
type Scene = {
  check: (browser: Browser, storybook: URL) => Promise<boolean>;
  id: string;
};

const SCENES: readonly Scene[] = [
  ...CROWDS.map((crowd) => ({
    check: (browser: Browser, storybook: URL) =>
      checked(browser, crowdUrl(storybook, crowd), crowd),
    id: crowd.id,
  })),
  ...DIALOGS.map((dialog) => ({
    check: (browser: Browser, storybook: URL) =>
      checkedDialog(browser, dialogUrl(storybook, dialog), dialog),
    id: dialog.id,
  })),
  ...NARROW_BARS.map((bar) => ({
    check: (browser: Browser, storybook: URL) =>
      checkedBar(browser, barUrl(storybook, bar), bar),
    id: bar.id,
  })),
];

/** The crowd, dialog or bar with `id`. Throws on one the harness does not know. */
const sceneNamed = (id: string): Scene =>
  named("test-harness-popovers", "crowd, dialog or bar", SCENES, id);

/** The story drawing `crowd`, alone in its frame. */
const crowdUrl = (storybook: URL, crowd: Crowd): string =>
  storyUrl(storybook, "crowd--crowded", `crowd:${crowd.id}`);

/** The story drawing `dialog`, alone in its frame. */
const dialogUrl = (storybook: URL, dialog: ResizingDialog): string =>
  storyUrl(storybook, "dialog--resizing", `dialog:${dialog.id}`);

/** The story drawing `bar`, alone in its frame. */
const barUrl = (storybook: URL, bar: NarrowBar): string =>
  storyUrl(
    storybook,
    "address-bar--narrow",
    `width:${bar.width};asking:!${bar.asking}`,
  );

/**
 * Draws `bar` at `url` and prints whether its site can be read, or what its
 * page asks for answered.
 */
const checkedBar = async (
  browser: Browser,
  url: string,
  bar: NarrowBar,
): Promise<boolean> => {
  const page = await browser.newPage({ viewport: SCREEN });
  await page.goto(url);
  const problems = bar.asking
    ? await unansweredProblems(page)
    : await cutSiteProblems(page);
  await page.close();
  return verdict(
    bar.id,
    problems,
    `shows its ${bar.asking ? "page's question" : "whole site"} in a window ${px(bar.width)} wide`,
  );
};

const cutSiteProblems = async (page: Page): Promise<readonly string[]> => {
  const site = page.locator("bdi");
  const whole = (await boxOf(site)).width;
  const shown = (await boxOf(site.locator(".."))).width;
  // A pixel over is rounding.
  return whole > shown + 1
    ? [`its site is ${px(whole)} wide and only ${px(shown)} of it shows`]
    : [];
};

/** The question opens from the permissions button, which must show for it. */
const unansweredProblems = async (page: Page): Promise<readonly string[]> => {
  await page.getByRole("button", { name: "Allow" }).waitFor();
  return (await page.getByLabel("Site permissions").first().isVisible())
    ? []
    : ["the button its page's question opens from is gone"];
};

/** Presses each of `dialog`'s choices at `url` and prints its verdict. */
const checkedDialog = async (
  browser: Browser,
  url: string,
  dialog: ResizingDialog,
): Promise<boolean> => {
  const page = await browser.newPage({ viewport: SCREEN });
  await page.goto(url);
  const problems = await dialogProblems(page, dialog, settled);
  await page.close();
  return verdict(
    dialog.id,
    problems,
    "holds its contents as its height changes",
  );
};

/** Prints whether `id` passed, which `passes` describes, or its `problems`. */
const verdict = (
  id: string,
  problems: readonly string[],
  passes: string,
): boolean => {
  if (problems.length === 0) {
    said(`PASS: ${id}: ${passes}`);
  } else {
    for (const problem of problems) {
      said(`FAIL: ${id}: ${problem}`);
    }
  }
  return problems.length === 0;
};

/** Opens `crowd`'s panel at `url` and prints its verdict. */
const checked = async (
  browser: Browser,
  url: string,
  crowd: Crowd,
): Promise<boolean> => {
  const page = await browser.newPage({ viewport: DESK });
  page.on("crash", () => {
    said(`test-harness-popovers: ${crowd.id}: the page's renderer crashed`);
  });

  // Each error the page reports, such as a ResizeObserver loop, which the
  // engine logs as the shell's error.
  const errors: string[] = [];
  await page.exposeFunction("popoverHarnessError", (message: string) => {
    errors.push(message);
  });
  await page.addInitScript(() => {
    window.addEventListener("error", (event) => {
      (
        window as unknown as { popoverHarnessError: (message: string) => void }
      ).popoverHarnessError(event.message);
    });
  });
  await page.goto(url);
  await page.locator("[data-crowd-scene]").waitFor();
  await pressed(page, crowd.presses);
  const panel = page.locator("[role=dialog][data-open]").last();
  const problems = [
    ...(await namelessProblems(panel)),
    ...(await focusProblems(page, panel)),
    ...offScreen("the panel", await boxOf(panel)),
    ...tooTall(await boxOf(panel)),
    ...coversBar(
      await boxOf(panel),
      await boxOf(page.locator("[data-crowd-bar]")),
    ),
    ...(crowd.drawer === undefined
      ? []
      : await drawerProblems(panel, crowd.drawer)),
    ...(crowd.toggle === undefined
      ? []
      : await toggleProblems(page, panel, crowd.toggle)),
    ...(crowd.arrive === undefined
      ? []
      : await arriveProblems(page, panel, crowd.arrive)),
    ...(await lastRowProblems(page, panel, crowd.last)),
    ...(await sidewaysProblems(panel)),
    ...(await squeezedButtons(panel)),
    ...(crowd.grow === undefined
      ? []
      : await growProblems(page, panel, crowd.grow)),
    // Last: it empties the panel.
    ...(crowd.shrink === undefined
      ? []
      : await shrinkProblems(panel, crowd.shrink)),
  ];
  await page.close();
  problems.push(
    ...errors.map((error) => `the page reports an error: ${error}`),
  );
  return verdict(
    crowd.id,
    problems,
    `fits ${percent(SCREEN_SHARE)} of a ${describe(SCREEN)} screen beside a taller one, and scrolls${crowd.drawer === undefined ? "" : `; its ${crowd.drawer} drawer grows and shrinks`}${crowd.toggle === undefined ? "" : "; it holds still when toggled"}${crowd.arrive === undefined ? "" : "; a row arriving moves the rows below smoothly"}${crowd.shrink === undefined ? "" : `; it shrinks when pressing ${crowd.shrink}`}${crowd.grow === undefined ? "" : `; it grows without a scrollbar when pressing ${crowd.grow.join(", ")}`}`,
  );
};

/** Presses each button or menu item named in `names`, in turn. */
const pressed = async (page: Page, names: readonly string[]) => {
  for (const name of names) {
    await page
      .getByRole("button", { exact: true, name })
      .or(page.getByRole("menuitem", { exact: true, name }))
      .first()
      .click();
    await settled(page);
  }
};

/**
 * What in `panel` moves when `toggle` puts it in another state, and then back:
 * the panel and each of its sections' headings must keep their places. The
 * panel's own title may slide to make room for a status under it.
 */
const toggleProblems = async (
  page: Page,
  panel: Locator,
  { off, on }: NonNullable<Crowd["toggle"]>,
): Promise<string[]> => {
  const before = await layoutOf(panel);
  await pressed(page, on);
  const toggled = await layoutOf(panel);
  await pressed(page, off);
  const after = await layoutOf(panel);
  return [
    ...moved(`pressing ${on.join(", ")}`, before, toggled),
    ...moved(`pressing ${off.join(", ")}`, toggled, after),
  ];
};

/**
 * Where `panel` and each section heading in it are, by name, to the pixel. A
 * heading's width is left out: it stretches to the controls beside it, which
 * may change.
 */
const layoutOf = async (panel: Locator): Promise<Map<string, string>> => {
  const headings = await Promise.all(
    (await panel.getByRole("heading", { level: 3 }).all()).map(
      async (heading) => {
        const { height, x, y } = await boxOf(heading);
        return [
          `"${await heading.innerText()}"`,
          `${px(height)} high at ${px(x)},${px(y)}`,
        ] as const;
      },
    ),
  );
  const { height, width, x, y } = await boxOf(panel);
  return new Map([
    ["the panel", `${px(width)}x${px(height)} at ${px(x)},${px(y)}`],
    ...headings,
  ]);
};

/** What moved or changed size between `before` and `after`, on `what`. */
const moved = (
  what: string,
  before: Map<string, string>,
  after: Map<string, string>,
): string[] =>
  [...before].flatMap(([name, place]) => {
    const now = after.get(name);
    return now === place
      ? []
      : [`${what} moves ${name} from ${place} to ${now ?? "nowhere"}`];
  });

/** Waits until every animation on `page` has ended. */
const settled = (page: Page) =>
  page.waitForFunction(() => document.getAnimations().length === 0, undefined, {
    timeout: SETTLE_TIMEOUT_MS,
  });

type Box = { height: number; width: number; x: number; y: number };

const boxOf = async (locator: Locator): Promise<Box> => {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(
      `test-harness-popovers: ${locator.toString()} is not drawn`,
    );
  } else {
    return box;
  }
};

/** What of `box` is off the screen, as `what`. */
const offScreen = (what: string, box: Box): string[] => [
  ...(box.y < 0 ? [`${what} runs ${px(-box.y)} off the top`] : []),
  ...(box.y + box.height > SCREEN.height
    ? [`${what} runs ${px(box.y + box.height - SCREEN.height)} off the bottom`]
    : []),
  ...(box.x < 0 ? [`${what} runs ${px(-box.x)} off the left`] : []),
  ...(box.x + box.width > SCREEN.width
    ? [`${what} runs ${px(box.x + box.width - SCREEN.width)} off the right`]
    : []),
];

/**
 * Whether the panel at `box` stands taller than {@link SCREEN_SHARE} of the
 * screen. A pixel over is rounding.
 */
const tooTall = (box: Box): string[] =>
  box.height > SCREEN.height * SCREEN_SHARE + 1
    ? [
        `the panel is ${px(box.height)} high, over ${percent(SCREEN_SHARE)} of the screen's ${px(SCREEN.height)}`,
      ]
    : [];

/** Whether the panel at `panel` covers the bar at `bar`, below it. */
const coversBar = (panel: Box, bar: Box): string[] =>
  panel.y < bar.y + bar.height
    ? [`the panel covers ${px(bar.y + bar.height - panel.y)} of the bar`]
    : [];

/**
 * Why the row holding `text` is out of reach: scrolled to, it must be on the
 * screen and inside `panel`.
 */
const lastRowProblems = async (
  page: Page,
  panel: Locator,
  text: string,
): Promise<string[]> => {
  const row = panel.getByText(text, { exact: true });
  await row.scrollIntoViewIfNeeded();
  await settled(page);
  const box = await boxOf(row);
  const around = await boxOf(panel);
  const inside =
    box.y >= around.y && box.y + box.height <= around.y + around.height;
  return [
    ...offScreen(`"${text}"`, box),
    ...(inside ? [] : [`"${text}" is outside the panel`]),
  ];
};

/** What a screen reader or an agent finds by its name. */
const NAMED_ROLES = [
  "button",
  "checkbox",
  "combobox",
  "link",
  "meter",
  "progressbar",
  "radio",
  "slider",
  "switch",
  "textbox",
] as const;

/** Whether `panel`, and each control in it, has no accessible name. */
const namelessProblems = async (panel: Locator): Promise<string[]> => {
  const page = panel.page();
  const named = page.getByRole("dialog", { name: /\S/ }).and(panel);
  const counts = await Promise.all(
    NAMED_ROLES.map(async (role) => ({
      nameless: await panel.getByRole(role, { name: /^\s*$/ }).count(),
      role,
    })),
  );
  return [
    ...((await named.count()) === 0 ? ["the panel has no name"] : []),
    ...counts
      .filter(({ nameless }) => nameless > 0)
      .map(({ nameless, role }) => `${String(nameless)} ${role}s have no name`),
  ];
};

/** More than any crowd has controls. */
const MOST_TABS = 400;

/**
 * Where the keyboard gets lost in `panel`: outside it once it is open, or on a
 * control that looks the same as without it. Tabs through every control, then
 * puts the focus and the scroll back.
 */
const focusProblems = async (page: Page, panel: Locator): Promise<string[]> => {
  if (
    !(await panel.evaluate((root) => root.contains(document.activeElement)))
  ) {
    return ["the panel opened without the focus"];
  }
  const start = await page.evaluateHandle(() => document.activeElement);
  // A focus style that fades in would look the same at first.
  const still = await page.addStyleTag({
    content: "*, *::before, *::after { transition: none !important }",
  });
  const unmarked = new Set<string>();
  // Up to the last control: tabbing past it shuts the panel.
  let last = false;
  for (let tabs = 0; tabs < MOST_TABS && !last; tabs += 1) {
    await page.keyboard.press("Tab");
    const at = await panel.evaluate(lookOfFocused);
    last = at.last;
    if (!at.marked) {
      unmarked.add(at.name);
    }
  }
  // Back to the top, where the other checks start.
  await panel.evaluate((root) => {
    for (const element of root.querySelectorAll("*")) {
      element.scrollTop = 0;
    }
  });
  await start.evaluate((element) => {
    (element as HTMLElement | null)?.focus({ preventScroll: true });
  });
  await still.evaluate((element) => {
    (element as Element).remove();
  });
  await settled(page);
  return [...unmarked].map((name) => `"${name}" shows no focus`);
};

/**
 * The focused control's name in `root`, and whether it looks focused: by an
 * outline, a caret, or any change to it or what is around it once it is not.
 * Runs in the page.
 */
const lookOfFocused = (
  root: HTMLElement | SVGElement,
): { last: boolean; marked: boolean; name: string } => {
  const at = document.activeElement;
  if (!(at instanceof HTMLElement) || !root.contains(at)) {
    throw new Error("test-harness-popovers: tabbing left the panel early");
  } else {
    const controls = [
      ...root.querySelectorAll<HTMLElement>(
        "a[href], button, input, textarea, [tabindex]",
      ),
    ].filter(
      (control) =>
        control.tabIndex >= 0 &&
        !control.matches(":disabled, [inert] *, [data-base-ui-focus-guard]") &&
        control.checkVisibility({ visibilityProperty: true }),
    );
    const around = [at, at.parentElement, at.parentElement?.parentElement];
    const look = () =>
      around
        .flatMap((element) =>
          element === null || element === undefined
            ? []
            : [undefined, "::before", "::after"].map((part) => {
                const style = getComputedStyle(element, part);
                return [
                  style.backgroundColor,
                  style.borderColor,
                  style.boxShadow,
                  style.outline,
                ].join();
              }),
        )
        .join();
    const focused = look();
    at.blur();
    const marked = look() !== focused;
    at.focus({ preventScroll: true });
    return {
      last: at === controls.at(-1),
      marked:
        marked ||
        at.matches("input, textarea") ||
        getComputedStyle(at).outlineStyle !== "none",
      name: at.getAttribute("aria-label") ?? at.innerText,
    };
  }
};

/** Each part of `panel` that scrolls sideways, which a panel never does. */
const sidewaysProblems = (panel: Locator): Promise<string[]> =>
  panel.evaluate((root) =>
    [root, ...root.querySelectorAll("*")]
      .filter(
        (element) =>
          ["auto", "scroll"].includes(getComputedStyle(element).overflowX) &&
          element.scrollWidth > element.clientWidth,
      )
      .map(
        (element) =>
          `the panel scrolls sideways: <${element.tagName.toLowerCase()}> holds ${(element.scrollWidth - element.clientWidth).toString()}px more than its width`,
      ),
  );

/**
 * Why the drawer behind `panel`'s `name` disclosure doesn't grow and shrink,
 * with the panel following it: pressed open and then, as soon as it has
 * opened, shut, its height must pass between nothing and its full height each
 * way, not jump, and the panel's height must keep up with it.
 */
const drawerProblems = async (
  panel: Locator,
  name: string,
): Promise<string[]> => {
  const trigger = panel.getByRole("button", { exact: true, name });
  const opening = await framesAfterPressing(trigger, undefined);
  const full = opening.drawer.at(-1);
  // base-ui names the drawer on its trigger only while it is open.
  const drawer = await trigger.getAttribute("aria-controls");
  if (full === undefined || full <= 1 || drawer === null) {
    return [`the ${name} drawer did not open`];
  } else {
    // Shut while the panel may still be settling, as a quick second press is.
    const closing = await framesAfterPressing(trigger, drawer);
    const shut = closing.drawer.at(-1);
    return [
      ...(passesBetween(opening.drawer, full)
        ? []
        : [`the ${name} drawer jumped to ${px(full)} as it opened`]),
      ...(passesBetween(closing.drawer, full)
        ? []
        : [`the ${name} drawer jumped from ${px(full)} as it shut`]),
      ...(shut === undefined || shut > 1
        ? [`the ${name} drawer did not shut`]
        : []),
      // Shut, the panel goes back to its height before the drawer opened.
      ...lagProblems(
        `as the ${name} drawer shuts`,
        closing,
        opening.panel[0] ?? 0,
      ),
    ];
  }
};

/**
 * Why the row holding `text` in `panel` doesn't move down smoothly as a row
 * arrives above it: it must pass through places between where it was and
 * where it ends, never moving more than half the way in one frame.
 */
const arriveProblems = async (
  page: Page,
  panel: Locator,
  text: string,
): Promise<string[]> => {
  const places = await panel
    .getByText(text, { exact: true })
    .evaluate(async (row, lengthMs) => {
      const frame = () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      const places = [row.getBoundingClientRect().y];
      window.dispatchEvent(new Event("crowd:arrive"));
      const start = performance.now();
      while (performance.now() - start < lengthMs) {
        await frame();
        places.push(row.getBoundingClientRect().y);
      }
      return places;
    }, ARRIVE_MS);
  await settled(page);
  const first = places[0] ?? 0;
  const last = places.at(-1) ?? 0;
  const steepest = Math.max(
    ...places.slice(1).map((place, index) => place - (places[index] ?? 0)),
  );
  if (last - first <= 1) {
    return [`a row arriving above "${text}" did not move it down`];
  } else if (steepest > (last - first) / 2) {
    return [
      `a row arriving above "${text}" moves it ${px(steepest)} in one frame, from ${px(first)} to ${px(last)}`,
    ];
  } else {
    return [];
  }
};

/**
 * Why `panel` doesn't follow its rows as pressing `name` takes them out: its
 * height must shrink, never by more than half the way in one frame, and it
 * must never scroll sideways as they go.
 */
const shrinkProblems = async (
  panel: Locator,
  name: string,
): Promise<string[]> => {
  const { heights, sideways } = await panel.evaluate(
    async (root, { lengthMs, name }) => {
      const button = [...root.querySelectorAll("button")].find(
        (found) => found.innerText.trim() === name,
      );
      if (button === undefined) {
        throw new Error(
          `test-harness-popovers: no ${name} button in the panel`,
        );
      }
      // Just after each frame is drawn: what it showed, with any easing the
      // popover started for it. Not a ResizeObserver: the popover's own eases
      // its height as it answers, which would leave one here undelivered.
      const heights: number[] = [root.getBoundingClientRect().height];
      // The most each part held past its width, by its tag.
      const sideways = new Map<Element, number>();
      const drawn = () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            setTimeout(resolve, 0);
          });
        });
      button.click();
      const start = performance.now();
      while (performance.now() - start < lengthMs) {
        await drawn();
        heights.push(root.getBoundingClientRect().height);
        for (const element of [root, ...root.querySelectorAll("*")]) {
          const over = element.scrollWidth - element.clientWidth;
          if (
            ["auto", "scroll"].includes(getComputedStyle(element).overflowX) &&
            over > (sideways.get(element) ?? 0)
          ) {
            sideways.set(element, over);
          }
        }
      }
      return {
        heights,
        sideways: [...sideways].map(
          ([element, over]) =>
            `<${element.tagName.toLowerCase()}> holds up to ${over.toString()}px more than its width`,
        ),
      };
    },
    { lengthMs: SHRINK_MS, name },
  );
  const first = heights[0] ?? 0;
  const last = heights.at(-1) ?? 0;
  const steepest = Math.max(
    ...heights.slice(1).map((height, index) => (heights[index] ?? 0) - height),
  );
  return [
    ...sideways.map(
      (problem) => `pressing ${name} scrolls the panel sideways: ${problem}`,
    ),
    ...heightProblems(name, first, last, steepest),
  ];
};

/**
 * Why `panel` shows a scrollbar as pressing `names`, in turn, grows it to a
 * height that fits: no part of it may show one on any frame of the last
 * press, when none shows once it has grown.
 */
const growProblems = async (
  page: Page,
  panel: Locator,
  names: readonly string[],
): Promise<string[]> => {
  await pressed(page, names.slice(0, -1));
  const name = names.at(-1) ?? "";
  const { heights, rest, scrollbars } = await panel.evaluate(
    async (root, { lengthMs, name }) => {
      const button = [...root.querySelectorAll("button")].find(
        (found) => found.getAttribute("aria-label") === name,
      );
      if (button === undefined) {
        throw new Error(
          `test-harness-popovers: no ${name} button in the panel`,
        );
      }
      const frame = () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      // Each part's scrollbar, by its width: an inline size its content box
      // and borders leave unexplained.
      const shown = () =>
        [root, ...root.querySelectorAll("*")].flatMap((element) => {
          const style = getComputedStyle(element);
          const bar =
            (element as HTMLElement).offsetWidth -
            element.clientWidth -
            Number.parseFloat(style.borderInlineStartWidth) -
            Number.parseFloat(style.borderInlineEndWidth);
          return bar > 0.5 ? [`<${element.tagName.toLowerCase()}>`] : [];
        });
      const heights: number[] = [root.getBoundingClientRect().height];
      const scrollbars = new Set<string>();
      button.click();
      const start = performance.now();
      while (performance.now() - start < lengthMs) {
        await frame();
        heights.push(root.getBoundingClientRect().height);
        for (const part of shown()) {
          scrollbars.add(part);
        }
      }
      return { heights, rest: shown(), scrollbars: [...scrollbars] };
    },
    { lengthMs: SHRINK_MS, name },
  );
  await settled(page);
  const first = heights[0] ?? 0;
  const last = heights.at(-1) ?? 0;
  return [
    ...(last - first <= 1
      ? [`pressing ${name} did not grow the panel from ${px(first)}`]
      : []),
    ...(rest.length === 0
      ? []
      : [
          `pressing ${name} grows the panel past fitting: ${rest.join(", ")} scrolls`,
        ]),
    ...scrollbars.map(
      (part) =>
        `pressing ${name} shows a scrollbar on ${part} as the panel grows to a height that fits`,
    ),
  ];
};

/**
 * Why a panel's height going from `first` to `last`, by at most `steepest` in
 * a frame, after pressing `name`, is no shrink.
 */
const heightProblems = (
  name: string,
  first: number,
  last: number,
  steepest: number,
): string[] => {
  if (first - last <= 1) {
    return [`pressing ${name} did not shrink the panel from ${px(first)}`];
  } else if (steepest > (first - last) / 2) {
    return [
      `pressing ${name} drops the panel's height ${px(steepest)} in one frame, from ${px(first)} to ${px(last)}`,
    ];
  } else {
    return [];
  }
};

/** Whether any of `heights` is clearly between nothing and `full`. */
const passesBetween = (heights: readonly number[], full: number) =>
  heights.some((height) => height > 1 && height < full - 1);

/**
 * The most the panel's height may fall behind its drawer's, as a share of the
 * way each goes: more is a panel holding its height while the drawer moves.
 */
const MAX_LAG = 0.5;

/**
 * Why the panel's height, going to `rest`, doesn't keep up with its drawer's
 * over `frames`: on no frame may the panel have gone {@link MAX_LAG} less of
 * its way than the drawer has of its own. A panel that holds its height, such
 * as one capped by the screen, has nowhere to go.
 */
const lagProblems = (
  what: string,
  { drawer, panel }: Frames,
  rest: number,
): string[] => {
  const drawerFrom = drawer[0] ?? 0;
  const panelFrom = panel[0] ?? 0;
  const drawerWay = Math.abs((drawer.at(-1) ?? 0) - drawerFrom);
  const panelWay = Math.abs(rest - panelFrom);
  const lag = Math.max(
    ...drawer.map(
      (height, index) =>
        Math.abs(height - drawerFrom) / drawerWay -
        Math.abs((panel[index] ?? panelFrom) - panelFrom) / panelWay,
    ),
  );
  return panelWay <= 1 || drawerWay <= 1 || lag <= MAX_LAG
    ? []
    : [
        `${what}, the panel falls ${percent(lag)} of the way behind it, holding near ${px(panelFrom)} before going to ${px(rest)}`,
      ];
};

/** Heights, a frame each, of a drawer (0 while there is none) and its panel. */
type Frames = { drawer: number[]; panel: number[] };

/**
 * Presses `trigger` and reads the height of `drawer`, or of the drawer it
 * names once pressed, and of the panel holding it, on every frame until the
 * drawer stops easing, for at most {@link DRAWER_MS}.
 */
const framesAfterPressing = (
  trigger: Locator,
  drawer: string | undefined,
): Promise<Frames> =>
  trigger.evaluate(
    async (button, { drawer, lengthMs }) => {
      const frame = () =>
        new Promise<number>((resolve) => {
          requestAnimationFrame(resolve);
        });
      const found = () => {
        const id = drawer ?? button.getAttribute("aria-controls");
        return id === null ? null : document.getElementById(id);
      };
      const panel = button.closest("[role=dialog]");
      if (panel === null) {
        throw new Error("test-harness-popovers: the drawer is in no panel");
      }
      const frames: { drawer: number[]; panel: number[] } = {
        drawer: [found()?.getBoundingClientRect().height ?? 0],
        panel: [panel.getBoundingClientRect().height],
      };
      const first = frames.drawer[0];
      // Until it has moved and stopped easing.
      const easing = () =>
        frames.drawer.at(-1) === first ||
        (found()?.getAnimations().length ?? 0) > 0;
      const start = performance.now();
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      while (performance.now() - start < lengthMs && easing()) {
        await frame();
        frames.drawer.push(found()?.getBoundingClientRect().height ?? 0);
        frames.panel.push(panel.getBoundingClientRect().height);
      }
      return frames;
    },
    { drawer, lengthMs: DRAWER_MS },
  );

const percent = (share: number) => `${Math.round(share * 100).toString()}%`;

const px = (value: number) => `${Math.round(value).toString()}px`;

const describe = ({ height, width }: { height: number; width: number }) =>
  `${width.toString()}x${height.toString()}`;

await main();
