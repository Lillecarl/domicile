import { beforeEach, describe, expect, it } from "bun:test";
import { Ok } from "@cprussin/option-result";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import { FakeDomicile } from "@domicile-desktop/sdk-react/fake-domicile";
import { fakeScreen } from "@domicile-desktop/showcase-kit/fake-screen";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { Desktop } from "./Desktop";

beforeEach(() => {
  localStorage.clear();
  // happy-dom lays nothing out, so nothing is anywhere.
  document.elementsFromPoint = () => [];
  document.documentElement.setPointerCapture = () => undefined;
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
const scale = (): string =>
  document.querySelector<HTMLElement>(".scaled")?.style.transform ?? "";

/** How large the land is drawn. */
const landSize = (): string => {
  const land = document.querySelector<HTMLElement>(".ground");
  return `${land?.style.width} ${land?.style.height}`;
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
    expect(lay()).toMatch(/^translate\(-?\d+px, -?\d+px\)$/);
  });

  // The engine draws a layer of its own at full size, however small a
  // transform shows it: zoomed out, all of the map ran the desktop out of
  // memory, and pieces of it and of the band went missing.
  it("draws the land no larger than it is shown", () => {
    desk();
    wheelZoom(60);
    wheelZoom(60);
    wheelZoom(60);
    const zoom = Math.exp(-3 * 60 * 0.006);
    const [width = 0, height = 0] = landSize()
      .split(" ")
      .map(Number.parseFloat);
    expect(width).toBeCloseTo(12_800 * zoom, 3);
    expect(height).toBeCloseTo(6000 * zoom, 3);
    expect(document.querySelector(".scaled .land")).toBeNull();
  });

  // The fade of a cut blanks the map, over and over while the key is held.
  it("zooms by a key without a cut", () => {
    const { press } = desk();
    press("Meta+minus");
    expect(scale()).not.toBe("scale(1)");
    expect(document.querySelector("[data-cut]")).toBeNull();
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
    expect(scale()).toBe("scale(1)");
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
