import { afterEach, describe, expect, it, jest } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { PageBubble } from "./PageBubble";

/** A popup shown for `cue`, recording the cues it asks to close. */
const popup = (cue: number, closed: number[]) => (
  <PageBubble
    closesAfter={2000}
    cue={cue}
    label="Zoom"
    onClose={(shown) => {
      closed.push(shown);
    }}
    open
  >
    <span>Body</span>
  </PageBubble>
);

const wait = (ms: number) => {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
};

describe(PageBubble, () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("asks to close what it showed once it has been up long enough", () => {
    jest.useFakeTimers();
    const closed: number[] = [];
    render(popup(1, closed));
    wait(1999);
    expect(closed).toStrictEqual([]);
    wait(1);
    expect(closed).toStrictEqual([1]);
  });

  it("waits again from each new thing it shows", () => {
    jest.useFakeTimers();
    const closed: number[] = [];
    const { rerender } = render(popup(1, closed));
    wait(1500);
    rerender(popup(2, closed));
    wait(1999);
    expect(closed).toStrictEqual([]);
    wait(1);
    expect(closed).toStrictEqual([2]);
  });

  // Its padding counts: the pointer crosses it on the way to a control.
  it("stays while the pointer is on it, and waits again once it leaves", () => {
    jest.useFakeTimers();
    const closed: number[] = [];
    render(popup(1, closed));
    fireEvent.pointerEnter(screen.getByRole("dialog"));
    wait(10_000);
    expect(closed).toStrictEqual([]);
    fireEvent.pointerLeave(screen.getByRole("dialog"));
    wait(2000);
    expect(closed).toStrictEqual([1]);
  });

  it("leaves the keyboard in the page when it opens", async () => {
    const { rerender } = render(<input aria-label="Page" />);
    screen.getByRole("textbox", { name: "Page" }).focus();
    rerender(
      <>
        <input aria-label="Page" />
        {popup(1, [])}
      </>,
    );
    await screen.findByText("Body");
    expect(screen.getByRole("textbox", { name: "Page" })).toHaveFocus();
  });

  // A portal drew it over the desktop, so it flashed over the next window
  // as windows switched. It belongs over its own page only.
  it("draws in the page it is over, not over the desktop", () => {
    render(<div data-testid="page">{popup(1, [])}</div>);
    expect(screen.getByTestId("page")).toContainElement(
      screen.getByRole("dialog", { name: "Zoom" }),
    );
  });

  it("asks to close on Escape", () => {
    const closed: number[] = [];
    render(popup(1, closed));
    fireEvent.keyDown(screen.getByText("Body"), { key: "Escape" });
    expect(closed).toStrictEqual([1]);
  });
});
