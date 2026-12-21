/**
 * The marks a user draws on a screenshot, in pixels of the picture they are
 * drawn on, and the undo history of drawing them.
 */

/** A point in the picture's pixels. */
export type Point = readonly [number, number];

/** What a drag on the picture draws. */
export enum Tool {
  Pen,
  Highlight,
  Arrow,
  Box,
  Circle,
  Text,
  Hide,
}

export enum MarkKind {
  Stroke,
  Arrow,
  Box,
  Circle,
  Text,
  Hide,
}

export const Mark = {
  Arrow: (from: Point, to: Point, color: string, width: number) => ({
    color,
    from,
    kind: MarkKind.Arrow as const,
    to,
    width,
  }),
  Box: (from: Point, to: Point, color: string, width: number) => ({
    color,
    from,
    kind: MarkKind.Box as const,
    to,
    width,
  }),
  Circle: (from: Point, to: Point, color: string, width: number) => ({
    color,
    from,
    kind: MarkKind.Circle as const,
    to,
    width,
  }),
  /** The area between two corners, covered over. */
  Hide: (from: Point, to: Point) => ({
    from,
    kind: MarkKind.Hide as const,
    to,
  }),
  /** A freehand line; `opacity` below 1 for a highlight. */
  Stroke: (
    points: readonly Point[],
    color: string,
    width: number,
    opacity: number,
  ) => ({
    color,
    kind: MarkKind.Stroke as const,
    opacity,
    points,
    width,
  }),
  /** `text` with its top left corner at `at`, `size` pixels tall. */
  Text: (at: Point, text: string, color: string, size: number) => ({
    at,
    color,
    kind: MarkKind.Text as const,
    size,
    text,
  }),
};

export type Mark = ReturnType<(typeof Mark)[keyof typeof Mark]>;

/** The marks drawn, and those undone that redo brings back, last first. */
export type Marking = {
  marks: readonly Mark[];
  undone: readonly Mark[];
};

export const NO_MARKS: Marking = { marks: [], undone: [] };

// Sizes in the desk's logical pixels; a picture of a denser screen draws
// them that many times bigger, so marks look alike on any screen.
const LINE = 4;
const HIGHLIGHT = 18;
const HIGHLIGHT_OPACITY = 0.4;

/** The size of text marks, in logical pixels. */
export const TEXT_SIZE = 20;

/**
 * What `tool` draws along `points`, dragged on a picture of `density` pixels
 * to the desk's logical pixel, or `undefined` for a shape dragged nowhere.
 * Text is typed, not dragged.
 */
export const drawn = (
  tool: Exclude<Tool, Tool.Text>,
  points: readonly [Point, ...Point[]],
  color: string,
  density: number,
): Mark | undefined => {
  const from = points[0];
  const to = points.at(-1) ?? from;
  const dragged = from[0] !== to[0] || from[1] !== to[1];
  switch (tool) {
    case Tool.Pen:
      return Mark.Stroke(points, color, LINE * density, 1);
    case Tool.Highlight:
      return Mark.Stroke(points, color, HIGHLIGHT * density, HIGHLIGHT_OPACITY);
    case Tool.Arrow:
      return dragged ? Mark.Arrow(from, to, color, LINE * density) : undefined;
    case Tool.Box:
      return dragged ? Mark.Box(from, to, color, LINE * density) : undefined;
    case Tool.Circle:
      return dragged ? Mark.Circle(from, to, color, LINE * density) : undefined;
    case Tool.Hide:
      return dragged ? Mark.Hide(from, to) : undefined;
  }
};

export const marked = (marking: Marking, mark: Mark): Marking => ({
  marks: [...marking.marks, mark],
  undone: [],
});

export const undone = (marking: Marking): Marking => {
  const last = marking.marks.at(-1);
  return last === undefined
    ? marking
    : { marks: marking.marks.slice(0, -1), undone: [last, ...marking.undone] };
};

export const redone = (marking: Marking): Marking => {
  const [next, ...rest] = marking.undone;
  return next === undefined
    ? marking
    : { marks: [...marking.marks, next], undone: rest };
};
