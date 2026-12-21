import type { ShotRect } from "@domicile-desktop/sdk/portal";

import type { Mark } from "./marks";
import {
  COVER,
  HALO,
  haloWidth,
  labelFont,
  ShapeKind,
  shapesOf,
} from "./shapes";

/**
 * What {@link paint} draws with, of a canvas's 2D context, which strokes
 * paths of type `Path`.
 */
export type Canvas2D<Path> = Pick<
  CanvasRenderingContext2D,
  | "fillStyle"
  | "fillRect"
  | "fillText"
  | "font"
  | "globalAlpha"
  | "lineCap"
  | "lineJoin"
  | "lineWidth"
  | "restore"
  | "save"
  | "strokeStyle"
  | "strokeText"
  | "textBaseline"
  | "translate"
> & {
  drawImage: (image: CanvasImageSource, ...at: number[]) => void;
  stroke: (path: Path) => void;
};

/**
 * Draws `crop` of `image` at the canvas's top left corner, and `marks`, which
 * are in the image's pixels, over it. Each style set is made a plain number
 * or string first, so the security gate sees no object, which could carry a
 * method or an address, set on the canvas.
 */
export const paint = <Path>(
  canvas: Canvas2D<Path>,
  image: CanvasImageSource,
  crop: ShotRect,
  marks: readonly Mark[],
  pathOf: (data: string) => Path,
): void => {
  canvas.drawImage(
    image,
    crop.x,
    crop.y,
    crop.width,
    crop.height,
    0,
    0,
    crop.width,
    crop.height,
  );
  canvas.translate(-crop.x, -crop.y);
  for (const shape of marks.flatMap(shapesOf)) {
    canvas.save();
    switch (shape.kind) {
      case ShapeKind.Line:
        canvas.globalAlpha = Number(shape.opacity);
        canvas.strokeStyle = String(shape.color);
        canvas.lineWidth = Number(shape.width);
        canvas.lineCap = "round";
        canvas.lineJoin = "round";
        canvas.stroke(pathOf(shape.path));
        break;
      case ShapeKind.Label:
        canvas.font = String(labelFont(shape.size));
        canvas.textBaseline = "top";
        canvas.lineJoin = "round";
        canvas.strokeStyle = String(HALO);
        canvas.lineWidth = Number(haloWidth(shape.size));
        canvas.strokeText(shape.text, ...shape.at);
        canvas.fillStyle = String(shape.color);
        canvas.fillText(shape.text, ...shape.at);
        break;
      case ShapeKind.Cover:
        canvas.fillStyle = String(COVER);
        canvas.fillRect(
          shape.area.x,
          shape.area.y,
          shape.area.width,
          shape.area.height,
        );
        break;
    }
    canvas.restore();
  }
};
