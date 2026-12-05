import { describe, expect, it } from "bun:test";
import { loadEmittedStylesheet } from "@domicile-desktop/test-support/emitted-stylesheet";
import { fireEvent, render } from "@testing-library/react";

import { token } from "../../styled-system/tokens";
import type { Rect } from "../rect";
import { OverviewBackdrop } from "./OverviewBackdrop";
import { cameraOf } from "./overview";
import { besideOf, overviewOf } from "./overview.fixture";
import { matrixOf, partway } from "./tiles";

// Loads the real stylesheet so the camera's and cards' easing resolve.
loadEmittedStylesheet(
  document,
  new URL("../../styled-system/styles.css", import.meta.url),
);

const backdropOf = (container: HTMLElement): HTMLElement => {
  const found = container.querySelector<HTMLElement>(
    "[data-overview-backdrop]",
  );
  if (found === null) {
    throw new Error("test: no backdrop");
  } else {
    return found;
  }
};

describe("OverviewBackdrop", () => {
  it("names each workspace under its tile", () => {
    const { container } = render(
      <OverviewBackdrop
        cards={{}}
        closing={false}
        onClosed={() => undefined}
        overviews={[overviewOf(false)]}
      />,
    );

    expect(backdropOf(container).textContent).toBe("13");
  });

  it("pulls back from the shown workspace's tile, and pushes back into it as it closes", () => {
    // The tiles move with the windows: from the camera on workspace 3, which
    // fills the screen, to where they rest, and back.
    const gridOf = (closing: boolean) => {
      const { container, unmount } = render(
        <OverviewBackdrop
          cards={{}}
          closing={closing}
          onClosed={() => undefined}
          overviews={[overviewOf(closing)]}
        />,
      );
      const grid = container.querySelector<HTMLElement>("[data-overview-grid]");
      const style = {
        from: grid?.style.getPropertyValue("--overview-from"),
        to: grid?.style.getPropertyValue("--overview-to"),
      };
      unmount();
      return style;
    };
    const opening = gridOf(false);
    const closing = gridOf(true);

    expect(opening.from).toMatch(/^matrix\(/);
    expect(opening.to).toBe("");
    expect(closing.to).toBe(opening.from);
  });

  it("slides the two tiles' cards along with their windows as they swap", () => {
    // The same cards, moved, so a swap cut short turns back as its windows
    // do. The names stay: they are the workspaces' places.
    const overview = overviewOf(false);
    const [one, three] = overview.tiles;
    const { container, rerender } = render(
      <OverviewBackdrop
        cards={{}}
        closing={false}
        onClosed={() => undefined}
        overviews={[overview]}
      />,
    );
    const cardOf = (id: string) =>
      container.querySelector<HTMLElement>(`[data-overview-card="${id}"]`);
    const before = cardOf("3");

    rerender(
      <OverviewBackdrop
        cards={{ "1": "3", "3": "1" }}
        closing={false}
        onClosed={() => undefined}
        overviews={[overview]}
      />,
    );

    // Screen-sized and shown through its tile, as the windows are, so its
    // size eases with them too.
    const { screen } = overview.screen.geometry;
    const seenIn = (box: Rect | undefined) => {
      const scale = (box?.width ?? 0) / screen.width;
      return `matrix(${scale.toString()}, 0, 0, ${scale.toString()}, ${(box?.x ?? 0).toString()}, ${(box?.y ?? 0).toString()})`;
    };
    expect(cardOf("3")).toBe(before);
    expect(cardOf("3")?.style.getPropertyValue("--card-at")).toBe(
      seenIn(one?.box),
    );
    expect(cardOf("1")?.style.getPropertyValue("--card-at")).toBe(
      seenIn(three?.box),
    );
    expect(cardOf("1")?.style.getPropertyValue("inline-size")).toBe(
      `${screen.width.toString()}px`,
    );
    expect(container.textContent).toBe("13");
  });

  it("draws a second screen's cards from that screen's corner", () => {
    const right = besideOf(overviewOf(false));
    const [five, six] = right.tiles;
    const { container } = render(
      <OverviewBackdrop
        cards={{ "5": "6", "6": "5" }}
        closing={false}
        onClosed={() => undefined}
        overviews={[overviewOf(false), right]}
      />,
    );
    const { screen } = right.screen.geometry;
    const seenIn = (box: Rect | undefined) => {
      const scale = (box?.width ?? 0) / screen.width;
      return `matrix(${scale.toString()}, 0, 0, ${scale.toString()}, ${((box?.x ?? 0) - screen.x).toString()}, ${((box?.y ?? 0) - screen.y).toString()})`;
    };
    const cardOf = (id: string) =>
      container.querySelector<HTMLElement>(`[data-overview-card="${id}"]`);

    expect(screen.x).not.toBe(0);
    expect(cardOf("6")?.style.getPropertyValue("--card-at")).toBe(
      seenIn(five?.box),
    );
    expect(cardOf("5")?.style.getPropertyValue("--card-at")).toBe(
      seenIn(six?.box),
    );
  });

  it("slides a card crossing to another monitor in from where it was", () => {
    // Each screen's cards are its own, so the card is drawn afresh on the
    // other: from its old tile, as that screen sees it.
    const left = overviewOf(false);
    const right = besideOf(left);
    const { container, rerender } = render(
      <OverviewBackdrop
        cards={{}}
        closing={false}
        onClosed={() => undefined}
        overviews={[left, right]}
      />,
    );
    const threesBox = left.tiles.find(({ name }) => name === "3")?.box;

    rerender(
      <OverviewBackdrop
        cards={{ "3": "5", "5": "3" }}
        closing={false}
        onClosed={() => undefined}
        overviews={[left, right]}
      />,
    );

    const { screen } = right.screen.geometry;
    const crossed = container.querySelector<HTMLElement>(
      '[data-overview-card="3"]',
    );
    const scale = (threesBox?.width ?? 0) / screen.width;
    expect(crossed?.closest("[data-overview-backdrop]")).toBe(
      container.querySelectorAll("[data-overview-backdrop]")[1] ?? null,
    );
    expect(crossed?.style.getPropertyValue("--card-from")).toBe(
      `matrix(${scale.toString()}, 0, 0, ${scale.toString()}, ${((threesBox?.x ?? 0) - screen.x).toString()}, ${((threesBox?.y ?? 0) - screen.y).toString()})`,
    );
    // Its next drawing is where it is.
    rerender(
      <OverviewBackdrop
        cards={{ "3": "5", "5": "3" }}
        closing={false}
        onClosed={() => undefined}
        overviews={[left, right]}
      />,
    );
    expect(
      container
        .querySelector<HTMLElement>('[data-overview-card="3"]')
        ?.style.getPropertyValue("--card-from"),
    ).toBe("");
  });

  it("eases the camera and a swap's cards on a spring", () => {
    const { container } = render(
      <OverviewBackdrop
        cards={{}}
        closing={false}
        onClosed={() => undefined}
        overviews={[overviewOf(false)]}
      />,
    );
    const spring = token("durations.springs.smooth");

    expect(transitionOf(gridOf(container))).toContain(spring);
    expect(
      transitionOf(
        container.querySelector<HTMLElement>('[data-overview-card="1"]'),
      ),
    ).toContain(spring);
  });

  it("keeps up with a pinch: the camera, the dimming and the names as far along as it is", () => {
    const overview = overviewOf(false);
    const { container } = render(
      <OverviewBackdrop
        cards={{}}
        closing={false}
        onClosed={() => undefined}
        overviews={[overview]}
        progress={0.25}
      />,
    );
    const grid = gridOf(container);

    expect(grid.style.getPropertyValue("--overview-to")).toBe(
      matrixOf(partway(cameraOf(overview), NO_MOVE, 0.25)),
    );
    expect(grid.style.transition).toBe("none");
    expect(backdropOf(container).style.opacity).toBe("0.25");
    expect(backdropOf(container).style.transition).toBe("none");
    expect(labelOf(container, "1").style.opacity).toBe("0.25");
  });

  it("is not closed by its camera arriving, nor a card's swap ending", () => {
    const closed: string[] = [];
    const { container } = render(
      <OverviewBackdrop
        cards={{}}
        closing={false}
        onClosed={() => closed.push("closed")}
        overviews={[overviewOf(false)]}
      />,
    );

    fireEvent(gridOf(container), transitionEnd("transform"));

    expect(closed).toStrictEqual([]);
  });

  it("says when its camera is back on the shown workspace", async () => {
    const closed = new Promise<void>((resolve) => {
      const { container } = render(
        <OverviewBackdrop
          cards={{}}
          closing
          onClosed={resolve}
          overviews={[overviewOf(true)]}
        />,
      );
      const card = container.querySelector('[data-overview-card="1"]');
      if (card !== null) {
        fireEvent(card, transitionEnd("transform"));
      }
      fireEvent(gridOf(container), transitionEnd("transform"));
    });

    expect(await closed).toBeUndefined();
  });

  it("closes at once once a pinch let go has left it shut, with nothing to ease", async () => {
    const closed = new Promise<void>((resolve) => {
      const { rerender } = render(
        <OverviewBackdrop
          cards={{}}
          closing={false}
          onClosed={resolve}
          overviews={[overviewOf(false)]}
          progress={0}
        />,
      );
      rerender(
        <OverviewBackdrop
          cards={{}}
          closing
          onClosed={resolve}
          overviews={[overviewOf(true)]}
        />,
      );
    });

    expect(await closed).toBeUndefined();
  });

  // The backdrop's own fade, which a pinch drives, brings the blur in and
  // out with it. The shell sets the device pixels to a CSS pixel with the
  // effects it lists.
  it.each([
    ["", ""],
    ["depth-of-field", "domicile-shader(depth-of-field, 12, 2)"],
  ])(
    "with effects '%s' blurs the wallpaper behind it as '%s'",
    (listed, filter) => {
      document.documentElement.setAttribute("data-shader-effects", listed);
      document.documentElement.style.setProperty("--device-pixel-ratio", "2");
      const { container } = render(
        <OverviewBackdrop
          cards={{}}
          closing={false}
          onClosed={() => undefined}
          overviews={[overviewOf(false)]}
        />,
      );
      const drawn = globalThis.getComputedStyle(
        backdropOf(container),
      ).backdropFilter;
      document.documentElement.removeAttribute("data-shader-effects");
      document.documentElement.style.removeProperty("--device-pixel-ratio");

      expect(drawn).toBe(filter);
    },
  );
});

/** A `transitionend`; happy-dom's `TransitionEvent` drops `propertyName`. */
const transitionEnd = (propertyName: string): Event =>
  Object.assign(new Event("transitionend", { bubbles: true }), {
    propertyName,
  });

const gridOf = (container: HTMLElement): HTMLElement => {
  const found = container.querySelector<HTMLElement>("[data-overview-grid]");
  if (found === null) {
    throw new Error("test: no grid");
  } else {
    return found;
  }
};

const labelOf = (container: HTMLElement, name: string): HTMLElement => {
  const found = [
    ...container.querySelectorAll<HTMLElement>("[data-overview-grid] > span"),
  ].find(({ textContent }) => textContent === name);
  if (found === undefined) {
    throw new Error(`test: no name ${name}`);
  } else {
    return found;
  }
};

const transitionOf = (element: HTMLElement | null): string =>
  element === null ? "" : globalThis.getComputedStyle(element).transition;

const NO_MOVE = { scale: 1, x: 0, y: 0 };
