import { describe, expect, it } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MarkupLayer } from "./MarkupLayer";
import type { Mark } from "./marks";
import { Mark as Marks, TEXT_SIZE, Tool } from "./marks";

const PICTURE = { height: 400, width: 800 };
// Shown at half size: 200x100 page pixels.
const CROP = { height: 200, width: 400, x: 10, y: 20 };

/** The layer, shown at 200x100 page pixels, and the marks it draws. */
const layer = (tool: Tool | undefined, marks: readonly Mark[] = []) => {
  const drawn: Mark[] = [];
  render(
    <MarkupLayer
      color="red"
      crop={CROP}
      density={2}
      marks={marks}
      onMark={(mark) => {
        drawn.push(mark);
      }}
      picture="data:image/png;base64,AA=="
      size={PICTURE}
      tool={tool}
    />,
  );
  const surface = screen.getByRole("application", {
    name: "Screenshot to mark up",
  });
  Object.assign(surface, {
    getBoundingClientRect: () => ({ height: 100, left: 0, top: 0, width: 200 }),
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
  });
  return { drawn, surface };
};

/** Drags on `surface` from `from` to `to`, in page pixels. */
const drag = (
  surface: HTMLElement,
  from: readonly [number, number],
  to: readonly [number, number],
) => {
  fireEvent.pointerDown(surface, {
    button: 0,
    clientX: from[0],
    clientY: from[1],
    pointerId: 1,
  });
  fireEvent.pointerMove(surface, {
    clientX: to[0],
    clientY: to[1],
    pointerId: 1,
  });
  fireEvent.pointerUp(surface, {
    clientX: to[0],
    clientY: to[1],
    pointerId: 1,
  });
};

describe(MarkupLayer, () => {
  it("draws what the tool draws along a drag, in the picture's pixels", () => {
    const { drawn, surface } = layer(Tool.Box);
    drag(surface, [5, 10], [50, 25]);
    expect(drawn).toStrictEqual([Marks.Box([20, 40], [110, 70], "red", 8)]);
  });

  it("draws nothing with no tool, leaving the pointer to what is under it", () => {
    const { drawn, surface } = layer(undefined);
    drag(surface, [5, 10], [50, 25]);
    expect(drawn).toStrictEqual([]);
  });

  it("types text where it is clicked, ending at Enter", async () => {
    const { drawn, surface } = layer(Tool.Text);
    drag(surface, [5, 10], [5, 10]);
    await userEvent.type(
      screen.getByRole("textbox", { name: "Text" }),
      "here{Enter}",
    );
    expect(drawn).toStrictEqual([
      Marks.Text([20, 40], "here", "red", TEXT_SIZE * 2),
    ]);
  });

  it("keeps the text typed when another place is clicked, and types there next", async () => {
    const { drawn, surface } = layer(Tool.Text);
    drag(surface, [5, 10], [5, 10]);
    await userEvent.type(screen.getByRole("textbox", { name: "Text" }), "one");
    drag(surface, [50, 25], [50, 25]);
    expect(drawn).toStrictEqual([
      Marks.Text([20, 40], "one", "red", TEXT_SIZE * 2),
    ]);
    await userEvent.type(
      screen.getByRole("textbox", { name: "Text" }),
      "two{Enter}",
    );
    expect(drawn).toStrictEqual([
      Marks.Text([20, 40], "one", "red", TEXT_SIZE * 2),
      Marks.Text([110, 70], "two", "red", TEXT_SIZE * 2),
    ]);
  });

  it("drops the text typed at Escape", async () => {
    const { drawn, surface } = layer(Tool.Text);
    drag(surface, [5, 10], [5, 10]);
    await userEvent.type(
      screen.getByRole("textbox", { name: "Text" }),
      "here{Escape}",
    );
    expect(drawn).toStrictEqual([]);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows the marks drawn", () => {
    layer(undefined, [Marks.Text([20, 40], "here", "red", 40)]);
    expect(screen.getByText("here")).toBeInTheDocument();
  });
});
