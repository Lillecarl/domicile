import { afterEach, beforeEach, describe, expect, it, jest } from "bun:test";
import { readFileSync } from "node:fs";
import { Ok } from "@cprussin/option-result";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import { FakeDomicile } from "@domicile-desktop/sdk-react/fake-domicile";
import { fakeScreen } from "@domicile-desktop/showcase-kit/fake-screen";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { Desktop } from "./Desktop";

beforeEach(() => {
  localStorage.clear();
  jest.useFakeTimers();
  // happy-dom lays nothing out, so nothing is anywhere.
  document.elementsFromPoint = () => [];
  document.documentElement.setPointerCapture = () => undefined;
});

afterEach(() => {
  jest.useRealTimers();
});

const desk = () => {
  const fake = new FakeDesktop();
  fake.answer("windows.setStates", () => Ok("set"));
  fake.answer("apps.installed", () => Ok([]));
  const { unmount } = render(
    <FakeDomicile fake={fake}>
      <Desktop />
    </FakeDomicile>,
  );
  act(() => {
    fake.set({
      browser: { windows: [] },
      displays: { list: [fakeScreen()] },
      notifications: { list: [] },
      windows: { focused: undefined },
    });
    fake.emit("windows.focuschange");
  });
  return {
    called: (name: string) =>
      fake.calls
        .filter(([called]) => called === name)
        .map(([, first]) => first),
    fake,
    open: (id: string, listed = id) => {
      act(() => {
        fake.appear(id, {
          height: 300,
          title: id,
          toplevelId: listed,
          width: 400,
        });
      });
      return spot(id);
    },
    press: (chord: string) => {
      act(() => {
        fake.press(chord);
      });
    },
    unmount,
  };
};

const spot = (id: string): HTMLElement =>
  screen.getByRole("region", { name: id });

const left = (id: string) => Number.parseInt(spot(id).style.left);

/** How the map is laid on the page. */
const lay = (): string =>
  document.querySelector<HTMLElement>(".map")?.style.transform ?? "";

/** How large the map is drawn. */
const scale = (): number => Number.parseFloat(lay().split("scale(")[1] ?? "");

const isGliding = (): boolean =>
  mapOf().getAttribute("data-gliding") === "true";

/** How large the land is drawn. */
const landSize = (): string => {
  const land = document.querySelector<HTMLElement>(".ground");
  return `${land?.style.width} ${land?.style.height}`;
};

/** Waits for a zoom to be over and the land to be drawn for it. */
const settle = () => {
  act(() => {
    jest.advanceTimersByTime(400);
  });
};

/** Turns the wheel over the bare map by `deltaY` with Ctrl held. */
const wheelZoom = (deltaY: number) => {
  // happy-dom's own wheel event drops `ctrlKey`.
  const wheel = new WheelEvent("wheel", { bubbles: true, deltaY });
  Object.defineProperty(wheel, "ctrlKey", { value: true });
  act(() => {
    mapOf().dispatchEvent(wheel);
  });
};

/** Drags `element` by `dx`, `dy`. */
const drag = (element: Element, dx: number, dy: number) => {
  const at = (x: number, y: number) => ({
    button: 0,
    clientX: x,
    clientY: y,
    pointerId: 1,
  });
  fireEvent.pointerDown(element, at(100, 100));
  fireEvent.pointerMove(element, at(100 + dx, 100 + dy));
  fireEvent.pointerUp(element, at(100 + dx, 100 + dy));
};

const signOf = (id: string): Element => {
  const sign = spot(id).querySelector(".sign");
  if (sign === null) {
    throw new Error(`${id} has no sign`);
  } else {
    return sign;
  }
};

const mapOf = (): Element => {
  const map = document.querySelector(".map");
  if (map === null) {
    throw new Error("there is no map");
  } else {
    return map;
  }
};

/** Each rule of Atlas's stylesheet, as happy-dom applies none of it. */
const stylesheet = (): readonly string[] =>
  readFileSync(new URL("atlas.css", import.meta.url), "utf8")
    .split("}")
    .map((rule) => rule.replaceAll(/\/\*[\s\S]*?\*\//g, "").trim());

describe("Desktop", () => {
  it("greets the user on an empty map", () => {
    const { open } = desk();
    expect(screen.getByText("Welcome to the map")).toBeVisible();
    open("one");
    expect(screen.queryByText("Welcome to the map")).toBeNull();
  });

  it("opens windows clear of each other, and goes to each", () => {
    const { called, open } = desk();
    const before = lay();
    const ids = ["one", "two", "three", "four", "five", "six", "seven"];
    for (const id of ids) {
      open(id);
    }
    const spots = ids.map((id) => {
      const { left: x, top: y } = spot(id).style;
      return `${x} ${y}`;
    });
    expect(new Set(spots).size).toBe(ids.length);
    expect(called("windows.focus")).toEqual(ids);
    expect(lay()).not.toBe(before);
  });

  it("moves a window by its sign, and keeps it there", () => {
    const { open } = desk();
    open("one");
    const from = left("one");
    drag(signOf("one"), 60, 0);
    expect(left("one")).toBe(from + 60);
    expect(localStorage.getItem("atlas.sheet.v1")).toContain(`${from + 60}`);
  });

  it("puts a window back where it was after a reload", () => {
    const before = desk();
    before.open("one", "first");
    drag(signOf("one"), 60, 0);
    const from = left("one");
    before.unmount();
    desk().open("one", "first");
    expect(left("one")).toBe(from);
  });

  it("gives a window none of another's from before a restart", () => {
    const before = desk();
    before.open("one", "first");
    drag(signOf("one"), 60, 0);
    const from = left("one");
    before.unmount();
    const { called, open } = desk();
    open("one", "second");
    expect(left("one")).not.toBe(from);
    expect(called("windows.focus")).toEqual(["one"]);
  });

  it("moves the map under a drag of its bare land", () => {
    desk();
    const before = lay();
    drag(mapOf(), 50, 30);
    expect(lay()).not.toBe(before);
  });

  // A layer drawn once is moved for free; one with a new size is drawn again.
  it("only moves the land's layer under a drag", () => {
    desk();
    drag(mapOf(), 50, 30);
    expect(landSize()).toBe("12800px 6000px");
    expect(lay()).toMatch(/^translate\(-?\d+px, -?\d+px\) scale\(1\)$/);
  });

  // The engine draws a layer of its own at full size, however small a
  // transform shows it: zoomed out, all of the map ran the desktop out of
  // memory, and pieces of it and of the band went missing.
  it("draws the land no larger than it is shown", () => {
    desk();
    wheelZoom(60);
    wheelZoom(60);
    wheelZoom(60);
    settle();
    const zoom = Math.exp(-3 * 60 * 0.006);
    const [width, height] = landSize().split(" ").map(Number.parseFloat);
    expect(width).toBeCloseTo(12_800 * zoom, 3);
    expect(height).toBeCloseTo(6000 * zoom, 3);
    expect(document.querySelector(".scaled .land")).toBeNull();
  });

  // Each step drew all the land again, and a key's was a quarter at once. The
  // stylesheet goes there, moving the land already drawn.
  it("glides to a key's zoom, and draws the land again once there", () => {
    const { press } = desk();
    const size = landSize();
    press("Meta+minus");
    expect(isGliding()).toBe(true);
    expect(scale()).toBe(0.8);
    expect(landSize()).toBe(size);
    // The fade of a cut would blank the map.
    expect(document.querySelector("[data-cut]")).toBeNull();
    settle();
    expect(isGliding()).toBe(false);
    expect(landSize()).toBe("10240px 4800px");
  });

  // The engine draws every page again at each new size of its window, and only
  // a transition holds them: without one, zooming over six pages kept the
  // graphics chip too busy for the desktop's own frames.
  it("has the stylesheet move the map on the way, and not the script", () => {
    const gliding = stylesheet().find((rule) =>
      rule.startsWith('.map[data-gliding="true"]'),
    );
    expect(gliding).toMatch(/transition: \d+ms/);
    expect(gliding).toMatch(/transition-property: transform/);
  });

  it("tells an app where it is once per zoom, not at each step", () => {
    const { called, open, press } = desk();
    open("one");
    settle();
    const before = called("windows.setBounds").length;
    for (let step = 0; step < 4; step++) {
      press("Meta+minus");
    }
    settle();
    expect(called("windows.setBounds").length - before).toBe(2);
  });

  it("adds up keys pressed before the last one's zoom is done", () => {
    const { press } = desk();
    press("Meta+minus");
    press("Meta+minus");
    expect(scale()).toBeCloseTo(0.64);
  });

  it("goes to the next window that way", () => {
    const { open, press } = desk();
    open("one");
    open("two");
    const way = left("two") > left("one") ? "h" : "l";
    press(`Meta+${way}`);
    expect(spot("one").dataset.active).toBe("true");
  });

  it("shows the whole map, and goes to the window picked there", () => {
    const { open, press } = desk();
    open("one");
    open("two");
    press("Meta+o");
    expect(screen.getByText("The whole map")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Go to one" }));
    expect(spot("one").dataset.active).toBe("true");
    expect(scale()).toBe(1);
  });

  it("goes to a square by its name", () => {
    const { press } = desk();
    press("Meta+d");
    const field = screen.getByLabelText("Go to");
    fireEvent.change(field, { target: { value: "a1" } });
    fireEvent.submit(field);
    expect(screen.getByText("Square A1")).toBeVisible();
    expect(screen.queryByLabelText("Go to")).toBeNull();
  });

  it("keeps a note until it is emptied", () => {
    const { press } = desk();
    press("Meta+n");
    const note = screen.getByLabelText("Note");
    expect(note).toHaveFocus();
    fireEvent.change(note, { target: { value: "Bring the map" } });
    expect(localStorage.getItem("atlas.sheet.v1")).toContain("Bring the map");
    fireEvent.change(note, { target: { value: "" } });
    fireEvent.blur(note);
    expect(screen.queryByLabelText("Note")).toBeNull();
  });

  it("fills the screen with a window, without the band", () => {
    const { open, press } = desk();
    open("one");
    press("Meta+f");
    expect(spot("one").style.height).toBe("900px");
    expect(screen.queryByText("Whole map")).toBeNull();
    press("Meta+f");
    expect(spot("one").style.height).toBe("300px");
  });

  it("covers the desk while it is locked", () => {
    const { fake } = desk();
    act(() => {
      fake.set({ session: { locked: true } });
    });
    expect(screen.getByLabelText("Passphrase")).toBeVisible();
  });
});
