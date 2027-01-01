// The map's land: all of it roughly, and the squares in view in detail.

import type { Box } from "@domicile-desktop/sdk/desktop/windows";
import { memo } from "react";

import { COLUMNS, ROWS, SHEET, SQUARE, squareNamed } from "./sheet";
import type { Terrain } from "./terrain";
import { terrainOf } from "./terrain";

/** The whole sheet's land, for a small map as well as from far above. */
export const RoughLand = memo(() => (
  <svg
    aria-hidden="true"
    className="land rough"
    viewBox={`0 0 ${SHEET.width} ${SHEET.height}`}
  >
    <Layers land={rough()} />
  </svg>
));
RoughLand.displayName = "RoughLand";

/** One square's land, drawn over the rough. */
export const SquareLand = memo(({ name }: { name: string }) => {
  const box = squareNamed(name);
  return box === undefined ? undefined : (
    <svg
      aria-hidden="true"
      className="land"
      style={{
        height: share(box.height, SHEET.height),
        left: share(box.x, SHEET.width),
        top: share(box.y, SHEET.height),
        width: share(box.width, SHEET.width),
      }}
      viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
    >
      <Layers land={detailed(name, box)} />
    </svg>
  );
});
SquareLand.displayName = "SquareLand";

/** Of the ground, whose size changes with the zoom. */
const share = (part: number, whole: number) => `${(part / whole) * 100}%`;

/** The lines between squares, each square's name in its corner. */
export const SquareLines = memo(() => (
  <svg
    aria-hidden="true"
    className="squares"
    viewBox={`0 0 ${SHEET.width} ${SHEET.height}`}
  >
    <path
      d={[
        ...COLUMNS.map((_, at) => `M${at * SQUARE.width} 0V${SHEET.height}`),
        ...ROWS.map((_, at) => `M0 ${at * SQUARE.height}H${SHEET.width}`),
        `M${SHEET.width} 0V${SHEET.height}H0`,
      ].join("")}
    />
    {COLUMNS.flatMap((letter, column) =>
      ROWS.map((number, row) => (
        <text
          key={`${letter}${number}`}
          x={column * SQUARE.width + 16}
          y={row * SQUARE.height + 28}
        >
          {letter}
          {number}
        </text>
      )),
    )}
  </svg>
));
SquareLines.displayName = "SquareLines";

const Layers = ({ land }: { land: Terrain }) => (
  <>
    <path className="dry" d={land.land} />
    <path className="meadow" d={land.meadow} />
    <path className="woods" d={land.woods} />
    <path className="depths" d={land.depths} />
    <path className="contours" d={land.contours} />
    <path className="heavy" d={land.heavy} />
    <path className="shore" d={land.shore} />
  </>
);

const DETAIL = 20;
const ROUGH = 100;

/** The land never changes, so each piece is worked out once. */
const drawn = new Map<string, Terrain>();

const once = (name: string, box: Box, step: number): Terrain => {
  const land = drawn.get(name) ?? terrainOf(box, step);
  drawn.set(name, land);
  return land;
};

const detailed = (name: string, box: Box) => once(name, box, DETAIL);

const rough = () => once("sheet", { ...SHEET, x: 0, y: 0 }, ROUGH);
