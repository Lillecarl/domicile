import { describe, expect, it } from "bun:test";

import { drawn, Mark, marked, NO_MARKS, redone, Tool, undone } from "./marks";

const RED = "#ef4444";

describe("drawn", () => {
  it("draws a pen line through every point, sized to the desk's density", () => {
    expect(
      drawn(
        Tool.Pen,
        [
          [1, 2],
          [3, 4],
          [5, 6],
        ],
        RED,
        2,
      ),
    ).toStrictEqual(
      Mark.Stroke(
        [
          [1, 2],
          [3, 4],
          [5, 6],
        ],
        RED,
        8,
        1,
      ),
    );
  });

  it("draws a highlight as a wide, see-through line", () => {
    expect(
      drawn(
        Tool.Highlight,
        [
          [0, 0],
          [9, 0],
        ],
        RED,
        1,
      ),
    ).toStrictEqual(
      Mark.Stroke(
        [
          [0, 0],
          [9, 0],
        ],
        RED,
        18,
        0.4,
      ),
    );
  });

  it("draws an arrow, box, circle or hidden area from the first point to the last", () => {
    const dragged = [
      [1, 1],
      [4, 9],
      [7, 3],
    ] as const;
    expect(drawn(Tool.Arrow, dragged, RED, 1)).toStrictEqual(
      Mark.Arrow([1, 1], [7, 3], RED, 4),
    );
    expect(drawn(Tool.Box, dragged, RED, 1)).toStrictEqual(
      Mark.Box([1, 1], [7, 3], RED, 4),
    );
    expect(drawn(Tool.Circle, dragged, RED, 1)).toStrictEqual(
      Mark.Circle([1, 1], [7, 3], RED, 4),
    );
    expect(drawn(Tool.Hide, dragged, RED, 1)).toStrictEqual(
      Mark.Hide([1, 1], [7, 3]),
    );
  });

  it("draws no shape from a click that drags nothing", () => {
    expect(
      drawn(
        Tool.Box,
        [
          [2, 2],
          [2, 2],
        ],
        RED,
        1,
      ),
    ).toBeUndefined();
  });

  it("draws a pen dot from a click", () => {
    expect(drawn(Tool.Pen, [[2, 2]], RED, 1)).toStrictEqual(
      Mark.Stroke([[2, 2]], RED, 4, 1),
    );
  });
});

describe("marking", () => {
  const first = Mark.Box([0, 0], [1, 1], RED, 4);
  const second = Mark.Text([2, 2], "here", RED, 20);

  it("undoes the last mark and redoes it", () => {
    const both = marked(marked(NO_MARKS, first), second);
    const undid = undone(both);
    expect(undid.marks).toStrictEqual([first]);
    expect(redone(undid)).toStrictEqual(both);
  });

  it("forgets what was undone once a new mark is drawn", () => {
    const again = marked(undone(marked(NO_MARKS, first)), second);
    expect(again.marks).toStrictEqual([second]);
    expect(redone(again)).toStrictEqual(again);
  });

  it("undoes nothing with no marks", () => {
    expect(undone(NO_MARKS)).toStrictEqual(NO_MARKS);
  });
});
