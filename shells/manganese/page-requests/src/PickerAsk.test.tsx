import { describe, expect, it } from "bun:test";
import type { WebViewPickerKind } from "@domicile-desktop/sdk/webview-element";
import { patchElements } from "@domicile-desktop/test-support/patch-elements";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { matchingOptions, PickerAsk } from "./PickerAsk";
import { hourName } from "./picker-values";
import type { PickerOption, PickerRequest } from "./usePickerRequest";

const TODAY = { day: 6, month: 11, year: 2026 };

/** A picker of `kind`, recording its answers. */
const pickerFor = (
  answers: string[],
  kind: WebViewPickerKind,
  {
    max = "",
    min = "",
    options = [] as readonly PickerOption[],
    step = "",
    value = "",
  } = {},
): PickerRequest => ({
  anchor: { height: 24, width: 120, x: 10, y: 40 },
  cancel: () => {
    answers.push("cancel");
  },
  choose: (picked) => {
    answers.push(`choose ${picked}`);
  },
  kind,
  max,
  min,
  options,
  step,
  value,
});

const open = (request: PickerRequest) =>
  render(<PickerAsk request={request} today={TODAY} />);

describe("PickerAsk", () => {
  it("hangs below its control", () => {
    open(pickerFor([], "date"));
    const card = screen.getByRole("dialog", { name: "Pick a date" });
    expect(card.style.insetInlineStart).toBe("10px");
    expect(card.style.insetBlockStart).toBe("68px");
  });

  it("keeps the old value on Escape", async () => {
    const answers: string[] = [];
    open(pickerFor(answers, "date", { value: "2026-11-06" }));
    screen.getByRole("button", { name: "November 6, 2026" }).focus();

    await userEvent.keyboard("{Escape}");

    expect(answers).toStrictEqual(["cancel"]);
  });

  it("keeps the old value on a press outside it", () => {
    const answers: string[] = [];
    const { container } = open(pickerFor(answers, "time"));

    fireEvent.pointerDown(container.firstElementChild as Element);

    expect(answers).toStrictEqual(["cancel"]);
  });

  describe("a date", () => {
    it("picks a day in the shown month", async () => {
      const answers: string[] = [];
      open(pickerFor(answers, "date", { value: "2026-11-06" }));

      expect(screen.getByRole("heading").textContent).toBe("November 2026");
      await userEvent.click(
        screen.getByRole("button", { name: "November 20, 2026" }),
      );

      expect(answers).toStrictEqual(["choose 2026-11-20"]);
    });

    it("turns the month and offers no day outside the limits", async () => {
      const answers: string[] = [];
      open(
        pickerFor(answers, "date", { max: "2026-12-10", value: "2026-11-06" }),
      );

      await userEvent.click(screen.getByRole("button", { name: "Next month" }));

      expect(screen.getByRole("heading").textContent).toBe("December 2026");
      expect(
        screen.getByRole("button", { name: "December 11, 2026" }),
      ).toHaveAttribute("aria-disabled", "true");
      await userEvent.click(
        screen.getByRole("button", { name: "December 11, 2026" }),
      );
      expect(answers).toStrictEqual([]);
    });

    // A disabled button takes no focus, so the arrow keys would stop there.
    it("walks past the limits without picking outside them", async () => {
      const answers: string[] = [];
      open(
        pickerFor(answers, "date", { max: "2026-11-06", value: "2026-11-06" }),
      );
      screen.getByRole("button", { name: "November 6, 2026" }).focus();

      await userEvent.keyboard("{ArrowRight}{Enter}");
      expect(
        screen.getByRole("button", { name: "November 7, 2026" }),
      ).toHaveFocus();
      await userEvent.keyboard("{ArrowLeft}{Enter}");

      expect(answers).toStrictEqual(["choose 2026-11-06"]);
    });

    it("picks today", async () => {
      const answers: string[] = [];
      open(pickerFor(answers, "date"));

      await userEvent.click(screen.getByRole("button", { name: "Today" }));

      expect(answers).toStrictEqual(["choose 2026-11-06"]);
    });

    it("walks days with the arrow keys and picks with Enter", async () => {
      const answers: string[] = [];
      open(pickerFor(answers, "date", { value: "2026-11-06" }));
      screen.getByRole("button", { name: "November 6, 2026" }).focus();

      await userEvent.keyboard("{ArrowDown}{ArrowRight}{Enter}");

      expect(answers).toStrictEqual(["choose 2026-11-14"]);
    });
  });

  it("picks a week as its ISO number", async () => {
    const answers: string[] = [];
    open(pickerFor(answers, "week", { value: "2026-W45" }));

    await userEvent.click(
      screen.getByRole("button", { name: "November 12, 2026" }),
    );

    expect(answers).toStrictEqual(["choose 2026-W46"]);
  });

  it("offers every day of the last week a page allows, and none after", async () => {
    const answers: string[] = [];
    open(pickerFor(answers, "week", { max: "2026-W45" }));

    await userEvent.click(
      screen.getByRole("button", { name: "November 9, 2026" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "November 7, 2026" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "This week" }));

    expect(answers).toStrictEqual(["choose 2026-W45", "choose 2026-W45"]);
  });

  it("says which days are in the picked week", () => {
    open(pickerFor([], "week", { value: "2026-W45" }));

    expect(
      screen
        .getAllByRole("button", { pressed: true })
        .map((day) => day.textContent),
    ).toStrictEqual(["2", "3", "4", "5", "6", "7", "8"]);
  });

  describe("the element it asks to focus", () => {
    /** Opens `request` with a caller that focuses what it is given. */
    const focused = (request: PickerRequest) => {
      const given: (HTMLElement | null)[] = [];
      const ref = (element: HTMLElement | null) => {
        given.push(element);
        element?.focus();
      };
      const { unmount } = render(
        <PickerAsk ref={ref} request={request} today={TODAY} />,
      );
      return { given, unmount };
    };

    it.each([
      "color",
      "date",
      "datetime-local",
      "list",
      "month",
      "time",
      "week",
    ] as const)("is given up when a %s picker closes", (kind) => {
      const { given, unmount } = focused(
        pickerFor([], kind, { options: [{ label: "", value: "#ffffff" }] }),
      );
      expect(given.at(-1)).toBe(document.activeElement as HTMLElement);
      expect(document.activeElement).not.toBe(document.body);

      unmount();

      expect(given.at(-1)).toBeNull();
    });

    it.each([
      ["date", "Next month"],
      ["date", "Previous month"],
      ["month", "Next year"],
      ["month", "Previous year"],
    ] as const)("stays on a %s picker's %s", async (kind, name) => {
      const { given } = focused(pickerFor([], kind));
      const turn = screen.getByRole("button", { name });

      await userEvent.click(turn);
      await userEvent.click(turn);

      expect(turn).toHaveFocus();
      expect(given.at(-1)).toBe(turn);
    });

    it("is a month inside the limits", () => {
      focused(pickerFor([], "month", { min: "2026-12" }));

      expect(screen.getByRole("button", { name: "Dec" })).toHaveFocus();
    });
  });

  it("picks a month", async () => {
    const answers: string[] = [];
    open(pickerFor(answers, "month", { value: "2026-11" }));

    await userEvent.click(screen.getByRole("button", { name: "Next year" }));
    await userEvent.click(screen.getByRole("button", { name: "Mar" }));

    expect(answers).toStrictEqual(["choose 2027-03"]);
  });

  describe("a time's limits", () => {
    /** The hours offered between `min` and `max`. */
    const hours = (min: string, max: string) => {
      open(pickerFor([], "time", { max, min, value: "12:00" }));
      return within(screen.getByRole("listbox", { name: "Hour" }))
        .getAllByRole("option")
        .filter((option) => option.getAttribute("aria-disabled") !== "true")
        .map((option) => option.textContent);
    };

    it("offers only the hours between them", () => {
      expect(hours("09:30", "11:00")).toStrictEqual(
        [9, 10, 11].map((hour) => hourName(hour)),
      );
    });

    it("spans midnight when the earliest is after the latest", () => {
      expect(hours("22:00", "01:00")).toStrictEqual(
        [0, 1, 22, 23].map((hour) => hourName(hour)),
      );
    });

    it("takes no time outside them", async () => {
      const answers: string[] = [];
      open(pickerFor(answers, "time", { min: "09:30", value: "10:00" }));
      const hour = within(screen.getByRole("listbox", { name: "Hour" }));

      await userEvent.click(hour.getByRole("option", { name: hourName(3) }));
      await userEvent.click(screen.getByRole("button", { name: "Done" }));
      await userEvent.click(hour.getByRole("option", { name: hourName(9) }));

      expect(answers).toStrictEqual(["choose 10:00"]);
      expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
    });
  });

  it("picks a time in the input's steps", async () => {
    const answers: string[] = [];
    open(pickerFor(answers, "time", { step: "900", value: "09:00" }));

    expect(
      screen
        .getAllByRole("option")
        .filter((option) => option.closest("[aria-label=Minute]"))
        .map((option) => option.textContent),
    ).toStrictEqual(["00", "15", "30", "45"]);
    await userEvent.click(screen.getByRole("option", { name: hourName(14) }));
    await userEvent.click(screen.getByRole("option", { name: "30" }));
    await userEvent.click(screen.getByRole("button", { name: "Done" }));

    expect(answers).toStrictEqual(["choose 14:30"]);
  });

  it("steps through a time's hours and minutes with the arrow keys", async () => {
    const answers: string[] = [];
    open(pickerFor(answers, "time", { step: "900", value: "09:00" }));
    act(() => {
      screen.getByRole("option", { name: hourName(9) }).focus();
    });

    // Up from 09, then to the minutes, past their end.
    await userEvent.keyboard("{ArrowUp}{Tab}{End}{ArrowDown}{ArrowUp}");
    expect(screen.getByRole("option", { name: "30" })).toHaveFocus();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.keyboard("{Enter}");

    expect(answers).toStrictEqual(["choose 08:30"]);
  });

  // `step` can leave the value between two minutes.
  it("reaches the minutes when none is picked", async () => {
    open(pickerFor([], "time", { step: "900", value: "09:07" }));
    act(() => {
      screen.getByRole("option", { name: hourName(9) }).focus();
    });

    await userEvent.tab();

    expect(document.activeElement?.closest("[aria-label=Minute]")).not.toBe(
      null,
    );
  });

  it("picks a date and a time together", async () => {
    const answers: string[] = [];
    open(pickerFor(answers, "datetime-local", { value: "2026-11-06T08:00" }));

    await userEvent.click(
      screen.getByRole("button", { name: "November 7, 2026" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Done" }));

    expect(answers).toStrictEqual(["choose 2026-11-07T08:00"]);
  });

  describe("a color", () => {
    it("takes a typed hex color", async () => {
      const answers: string[] = [];
      open(pickerFor(answers, "color", { value: "#000000" }));

      const hex = screen.getByLabelText("Hex");
      await userEvent.clear(hex);
      await userEvent.type(hex, "1971C2{Enter}");

      expect(answers).toStrictEqual(["choose #1971c2"]);
    });

    it("offers the page's suggested colors", async () => {
      const answers: string[] = [];
      open(
        pickerFor(answers, "color", {
          options: [{ label: "Brand blue", value: "#1971c2" }],
          value: "#000000",
        }),
      );

      await userEvent.click(screen.getByRole("button", { name: "Brand blue" }));

      expect(answers).toStrictEqual(["choose #1971c2"]);
    });
  });

  describe("a color picked by hand", () => {
    const FIELD = { name: "Saturation and brightness" };

    it("moves by the arrow keys, further with Shift, and stops at the edge", async () => {
      const answers: string[] = [];
      open(pickerFor(answers, "color", { value: "#ff0000" }));
      act(() => {
        screen.getByRole("slider", FIELD).focus();
      });

      // Already as bright as it goes, then a tenth and a fiftieth darker.
      await userEvent.keyboard(
        "{ArrowUp}{Shift>}{ArrowDown}{/Shift}{ArrowDown}",
      );
      await userEvent.click(screen.getByRole("button", { name: "Done" }));

      // 88% of 255.
      expect(answers).toStrictEqual(["choose #e00000"]);
    });

    it("follows the pointer only while it is held", () => {
      const answers: string[] = [];
      open(pickerFor(answers, "color", { value: "#ff0000" }));
      const field = screen.getByRole("slider", FIELD);
      field.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);

      fireEvent.pointerMove(field, { clientX: 10, clientY: 90, pointerId: 1 });
      expect(field).toHaveAttribute("aria-valuetext", "#ff0000");
      fireEvent.pointerDown(field, { clientX: 50, clientY: 0, pointerId: 1 });
      expect(field).toHaveAttribute("aria-valuetext", "#ff8080");
      fireEvent.pointerMove(field, { clientX: 100, clientY: 0, pointerId: 1 });
      expect(field).toHaveAttribute("aria-valuetext", "#ff0000");
    });

    it("keeps the shade as the hue moves, dropping a half-typed hex", async () => {
      const answers: string[] = [];
      open(pickerFor(answers, "color", { value: "#ff0000" }));
      await userEvent.clear(screen.getByLabelText("Hex"));

      fireEvent.change(screen.getByRole("slider", { name: "Hue" }), {
        target: { value: "120" },
      });
      await userEvent.click(screen.getByRole("button", { name: "Done" }));

      expect(answers).toStrictEqual(["choose #00ff00"]);
    });
  });

  describe("a list", () => {
    const options = [
      { label: "", value: "Blink" },
      { label: "Firefox's engine", value: "Gecko" },
      { label: "", value: "WebKit" },
    ];

    it("narrows to what was typed", () => {
      expect(
        matchingOptions(pickerFor([], "list", { options, value: "IT" })).map(
          (option) => option.value,
        ),
      ).toStrictEqual(["WebKit"]);
      expect(
        matchingOptions(pickerFor([], "list", { options, value: "zz" })),
      ).toHaveLength(3);
    });

    it("moves through the options with the arrow keys, stopping at each end", async () => {
      const answers: string[] = [];
      open(pickerFor(answers, "list", { options }));
      act(() => {
        screen.getByRole("option", { name: /Blink/ }).focus();
      });

      await userEvent.keyboard(
        "{ArrowUp}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}{Enter}",
      );

      expect(answers).toStrictEqual(["choose Gecko"]);
    });

    it("picks an option", async () => {
      const answers: string[] = [];
      open(pickerFor(answers, "list", { options, value: "fire" }));

      await userEvent.click(screen.getByRole("option", { name: /Gecko/ }));

      expect(answers).toStrictEqual(["choose Gecko"]);
    });
  });

  describe("where it hangs", () => {
    /** Lay out the page at 400 by 300 and the picker at 200 by 100. */
    const placedFor = (x: number, y: number, height = 20) => {
      const restored = Object.entries({
        clientHeight: 300,
        clientWidth: 400,
        offsetHeight: 100,
        offsetWidth: 200,
      }).map(([name, size]) =>
        patchElements(name, () => ({ get: () => size })),
      );
      try {
        open({
          ...pickerFor([], "date"),
          anchor: { height, width: 80, x, y },
        });
        const { style } = screen.getByRole("dialog");
        return [style.insetInlineStart, style.insetBlockStart];
      } finally {
        for (const restore of restored) {
          restore();
        }
      }
    };

    it("is above a control with no room below it", () => {
      expect(placedFor(10, 250)).toStrictEqual(["10px", "146px"]);
    });

    it("is below one with no room either way", () => {
      expect(placedFor(10, 50, 200)).toStrictEqual(["10px", "254px"]);
    });

    it("stays inside the page across", () => {
      expect(placedFor(390, 50)).toStrictEqual(["200px", "74px"]);
    });
  });
});
