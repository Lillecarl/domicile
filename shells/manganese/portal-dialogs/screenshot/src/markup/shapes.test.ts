import { describe, expect, it } from "bun:test";

import { Mark } from "./marks";
import { Shape, shapesOf } from "./shapes";

const RED = "#ef4444";

describe(shapesOf, () => {
  it("draws a stroke as a line through its points", () => {
    expect(
      shapesOf(
        Mark.Stroke(
          [
            [1, 2],
            [3, 4],
          ],
          RED,
          4,
          0.4,
        ),
      ),
    ).toStrictEqual([Shape.Line("M1 2L3 4", RED, 4, 0.4)]);
  });

  it("draws a stroke of one point as a dot", () => {
    expect(shapesOf(Mark.Stroke([[1, 2]], RED, 4, 1))).toStrictEqual([
      Shape.Line("M1 2l0 0", RED, 4, 1),
    ]);
  });

  it("draws an arrow as a line and a head at its end", () => {
    const [shape] = shapesOf(Mark.Arrow([0, 0], [100, 0], RED, 4));
    // The head's sides meet the line at its tip, swept back 30 degrees,
    // five lines wide.
    expect(shape).toStrictEqual(
      Shape.Line("M0 0L100 0M82.68 -10L100 0L82.68 10", RED, 4, 1),
    );
  });

  it("draws a box between its corners, whichever way it was dragged", () => {
    expect(shapesOf(Mark.Box([5, 6], [1, 2], RED, 4))).toStrictEqual([
      Shape.Line("M1 2H5V6H1Z", RED, 4, 1),
    ]);
  });

  it("draws a circle as the ellipse inside its corners", () => {
    expect(shapesOf(Mark.Circle([0, 0], [4, 2], RED, 4))).toStrictEqual([
      Shape.Line("M0 1a2 1 0 1 0 4 0a2 1 0 1 0 -4 0Z", RED, 4, 1),
    ]);
  });

  it("draws text and a hidden area as themselves", () => {
    expect(shapesOf(Mark.Text([1, 2], "here", RED, 20))).toStrictEqual([
      Shape.Label([1, 2], "here", RED, 20),
    ]);
    expect(shapesOf(Mark.Hide([5, 6], [1, 2]))).toStrictEqual([
      Shape.Cover({ height: 4, width: 4, x: 1, y: 2 }),
    ]);
  });
});
