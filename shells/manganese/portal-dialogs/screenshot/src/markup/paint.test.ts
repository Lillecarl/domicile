import { describe, expect, it } from "bun:test";

import { Mark } from "./marks";
import type { Canvas2D } from "./paint";
import { paint } from "./paint";

/** A canvas that writes down what is drawn on it, and with what. */
const recording = (): { calls: string[]; canvas: Canvas2D<string> } => {
  const calls: string[] = [];
  const state: Pick<
    Canvas2D<string>,
    | "fillStyle"
    | "font"
    | "globalAlpha"
    | "lineCap"
    | "lineJoin"
    | "lineWidth"
    | "strokeStyle"
    | "textBaseline"
  > = {
    fillStyle: "",
    font: "",
    globalAlpha: 1,
    lineCap: "butt",
    lineJoin: "miter",
    lineWidth: 1,
    strokeStyle: "",
    textBaseline: "alphabetic",
  };
  const canvas = Object.assign(state, {
    drawImage: (_image: unknown, ...at: number[]) =>
      calls.push(`drawImage ${at.join(" ")}`),
    fillRect: (...at: number[]) =>
      calls.push(`fillRect ${at.join(" ")} ${state.fillStyle}`),
    fillText: (text: string, x: number, y: number) =>
      calls.push(
        `fillText ${text} ${String(x)} ${String(y)} ${state.fillStyle} ${state.font} ${state.textBaseline}`,
      ),
    restore: () => calls.push("restore"),
    save: () => calls.push("save"),
    stroke: (path: string) =>
      calls.push(
        `stroke ${path} ${state.strokeStyle} ${String(state.lineWidth)} ${String(state.globalAlpha)} ${state.lineCap} ${state.lineJoin}`,
      ),
    strokeText: (text: string, x: number, y: number) =>
      calls.push(
        `strokeText ${text} ${String(x)} ${String(y)} ${state.strokeStyle} ${String(state.lineWidth)}`,
      ),
    translate: (x: number, y: number) =>
      calls.push(`translate ${String(x)} ${String(y)}`),
  });
  return { calls, canvas };
};

const IMAGE = {} as CanvasImageSource;
const CROP = { height: 50, width: 100, x: 10, y: 20 };

describe(paint, () => {
  it("draws the picked part of the picture at the canvas's corner", () => {
    const { calls, canvas } = recording();
    paint(canvas, IMAGE, CROP, [], (path) => path);
    expect(calls).toStrictEqual([
      "drawImage 10 20 100 50 0 0 100 50",
      "translate -10 -20",
    ]);
  });

  it("strokes lines, labels text over a halo and covers hidden areas", () => {
    const { calls, canvas } = recording();
    paint(
      canvas,
      IMAGE,
      CROP,
      [
        Mark.Box([10, 20], [30, 40], "red", 4),
        Mark.Text([15, 25], "here", "red", 20),
        Mark.Hide([12, 22], [14, 24]),
      ],
      (path) => path,
    );
    expect(calls.slice(2)).toStrictEqual([
      "save",
      "stroke M10 20H30V40H10Z red 4 1 round round",
      "restore",
      "save",
      "strokeText here 15 25 rgb(0 0 0 / 60%) 4",
      "fillText here 15 25 red 600 20px sans-serif top",
      "restore",
      "save",
      "fillRect 12 22 2 2 #111827",
      "restore",
    ]);
  });
});
