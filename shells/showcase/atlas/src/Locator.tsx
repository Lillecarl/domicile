import type { Box } from "@domicile-desktop/sdk/desktop/windows";
import type { PointerEvent } from "react";

import { RoughLand } from "./Land";
import type { Point } from "./sheet";
import { SHEET } from "./sheet";
import type { Spots } from "./windows";

const WIDTH = 256;
const SCALE = WIDTH / SHEET.width;

type Props = {
  /** Its bottom right corner on the page. */
  corner: Point;
  spots: Spots;
  active: string | undefined;
  /** What of the map is in view. */
  shown: Box;
  /** The user pressed or dragged at `point` of the map. */
  onLook: (point: Point) => void;
};

/** The whole map in a corner, with what is in view outlined. */
export const Locator = ({ active, corner, onLook, shown, spots }: Props) => {
  const look = (event: PointerEvent<HTMLDivElement>) => {
    const { left, top } = event.currentTarget.getBoundingClientRect();
    onLook({
      x: (event.clientX - left) / SCALE,
      y: (event.clientY - top) / SCALE,
    });
  };
  return (
    <div
      className="locator"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        look(event);
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1) {
          look(event);
        }
      }}
      style={{
        height: SHEET.height * SCALE,
        left: corner.x - WIDTH - 20,
        top: corner.y - SHEET.height * SCALE - 20,
        width: WIDTH,
      }}
    >
      <RoughLand />
      {[...spots].map(([id, box]) => (
        <i data-active={id === active} key={id} style={small(box)} />
      ))}
      <b style={outline(shown)} />
    </div>
  );
};

/** `small`, placed by a transform, so moving it draws nothing again. */
const outline = (box: Box) => {
  const { height, left, top, width } = small(box);
  return { height, transform: `translate(${left}px, ${top}px)`, width };
};

const small = ({ height, width, x, y }: Box) => ({
  height: height * SCALE,
  left: x * SCALE,
  top: y * SCALE,
  width: width * SCALE,
});
