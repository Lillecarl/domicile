import type { ShotRect } from "@domicile-desktop/sdk/portal";

import type { Mark, Point } from "./marks";
import { MarkKind } from "./marks";

/**
 * What a mark draws, in a form both the editor's SVG and the canvas that
 * makes the saved picture draw alike: paths as SVG path data, which a canvas
 * reads as a `Path2D`.
 */
export enum ShapeKind {
  Line,
  Label,
  Cover,
}

export const Shape = {
  /** `area` filled with {@link COVER}, so nothing under it can be read back. */
  Cover: (area: ShotRect) => ({
    area,
    kind: ShapeKind.Cover as const,
  }),
  /** Text with its top left corner at `at`. */
  Label: (at: Point, text: string, color: string, size: number) => ({
    at,
    color,
    kind: ShapeKind.Label as const,
    size,
    text,
  }),
  /** Path data stroked with round ends and joins. */
  Line: (path: string, color: string, width: number, opacity: number) => ({
    color,
    kind: ShapeKind.Line as const,
    opacity,
    path,
    width,
  }),
};

export type Shape = ReturnType<(typeof Shape)[keyof typeof Shape]>;

/** What hidden areas are filled with. */
export const COVER = "#111827";

/** The outline under text, so it reads over any picture. */
export const HALO = "rgb(0 0 0 / 60%)";

/** The font of text marks, `size` pixels tall. */
export const labelFont = (size: number): string =>
  `600 ${String(size)}px sans-serif`;

/** The width of the halo under text `size` pixels tall. */
export const haloWidth = (size: number): number => size / 5;

// An arrow's head: its sides' sweep back from the line, and their length in
// line widths.
const HEAD_ANGLE = Math.PI / 6;
const HEAD_LENGTH = 5;

export const shapesOf = (mark: Mark): readonly Shape[] => {
  switch (mark.kind) {
    case MarkKind.Stroke:
      return [
        Shape.Line(
          strokePath(mark.points),
          mark.color,
          mark.width,
          mark.opacity,
        ),
      ];
    case MarkKind.Arrow:
      return [
        Shape.Line(
          arrowPath(mark.from, mark.to, mark.width),
          mark.color,
          mark.width,
          1,
        ),
      ];
    case MarkKind.Box: {
      const { height, width, x, y } = between(mark.from, mark.to);
      return [
        Shape.Line(
          `M${num(x)} ${num(y)}H${num(x + width)}V${num(y + height)}H${num(x)}Z`,
          mark.color,
          mark.width,
          1,
        ),
      ];
    }
    case MarkKind.Circle:
      return [
        Shape.Line(
          ellipsePath(between(mark.from, mark.to)),
          mark.color,
          mark.width,
          1,
        ),
      ];
    case MarkKind.Text:
      return [Shape.Label(mark.at, mark.text, mark.color, mark.size)];
    case MarkKind.Hide:
      return [Shape.Cover(between(mark.from, mark.to))];
  }
};

/** A line through `points`; one point is a dot, which round ends draw. */
const strokePath = (points: readonly Point[]): string =>
  points.length === 1
    ? `M${pair(points[0])}l0 0`
    : points
        .map((point, index) => `${index === 0 ? "M" : "L"}${pair(point)}`)
        .join("");

const arrowPath = (from: Point, to: Point, width: number): string => {
  const back = Math.atan2(from[1] - to[1], from[0] - to[0]);
  const side = (turn: number): Point => [
    to[0] + HEAD_LENGTH * width * Math.cos(back + turn),
    to[1] + HEAD_LENGTH * width * Math.sin(back + turn),
  ];
  return `M${pair(from)}L${pair(to)}M${pair(side(HEAD_ANGLE))}L${pair(to)}L${pair(side(-HEAD_ANGLE))}`;
};

/** The ellipse inside `area`, as two half arcs. */
const ellipsePath = ({ height, width, x, y }: ShotRect): string => {
  const [rx, ry] = [width / 2, height / 2];
  const radii = `${num(rx)} ${num(ry)} 0 1 0`;
  return `M${num(x)} ${num(y + ry)}a${radii} ${num(width)} 0a${radii} ${num(-width)} 0Z`;
};

/** The rectangle with corners `a` and `b`. */
const between = (a: Point, b: Point): ShotRect => ({
  height: Math.abs(a[1] - b[1]),
  width: Math.abs(a[0] - b[0]),
  x: Math.min(a[0], b[0]),
  y: Math.min(a[1], b[1]),
});

const pair = (point: Point | undefined): string => {
  if (point === undefined) {
    throw new Error("a stroke of no points");
  } else {
    return `${num(point[0])} ${num(point[1])}`;
  }
};

/** `value` to two decimals, without trailing zeros. */
const num = (value: number): string => String(Math.round(value * 100) / 100);
