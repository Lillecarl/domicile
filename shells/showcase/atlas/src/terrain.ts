// Made-up land, the same on every desk: its heights, and the lines and shores
// a map draws of them.

import type { Box } from "@domicile-desktop/sdk/desktop/windows";

/** Land above this is dry. */
const SHORE = 0.38;

/** From one contour to the next; every fifth is drawn heavier. */
const INTERVAL = 0.026;
const HEAVY = 5;

/** The width of the largest hills. */
const HILL = 760;

/** From 0 to about 1. */
export const heightAt = (x: number, y: number): number =>
  OCTAVES.reduce(
    (sum, { amount, scale, shift, turn }) =>
      sum +
      amount *
        noise(
          (x * turn.x - y * turn.y) * scale + shift.x,
          (x * turn.y + y * turn.x) * scale + shift.y,
        ),
    0,
  );

/** Each turned from the last, so no grid shows through. */
const OCTAVES = Array.from({ length: 3 }, (_, octave) => ({
  amount: 0.58 * 0.4 ** octave,
  scale: 2.05 ** octave / HILL,
  shift: { x: 7.3 * octave + 3, y: 2.1 * octave + 9 },
  turn: { x: Math.cos(octave + 0.5), y: Math.sin(octave + 0.5) },
}));

/** Smooth noise between random heights at whole numbers. */
const noise = (x: number, y: number): number => {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const across = eased(x - left);
  const down = eased(y - top);
  return (
    (random(left, top) * (1 - across) + random(left + 1, top) * across) *
      (1 - down) +
    (random(left, top + 1) * (1 - across) +
      random(left + 1, top + 1) * across) *
      down
  );
};

const eased = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

const random = (x: number, y: number): number => {
  const wild = Math.sin(x * 127.1 + y * 311.7) * 43_758.5453;
  return wild - Math.floor(wild);
};

/** SVG paths, from the bottom layer to the top. */
export type Terrain = {
  /** All that is dry; the rest is water. */
  land: string;
  meadow: string;
  woods: string;
  depths: string;
  contours: string;
  heavy: string;
  shore: string;
};

/** The land in `box`, drawn from heights `step` apart. */
export const terrainOf = (box: Box, step: number): Terrain => {
  const heights = heightsOf(box, step);
  const cells = cellsOf(heights);
  // An area ends at the box, as if the land around it were bottomless.
  const cut = cellsOf(surrounded(heights));
  const lines = (levels: readonly number[]) =>
    levels.map((level) => linesAt(cells, level)).join("");
  const rises = Array.from(
    { length: Math.floor((1 - SHORE) / INTERVAL) },
    (_, at) => at + 1,
  );
  return {
    contours: lines(
      rises.filter((at) => at % HEAVY !== 0).map((at) => SHORE + at * INTERVAL),
    ),
    depths: lines(rises.map((at) => SHORE - at * INTERVAL * 1.3)),
    heavy: lines(
      rises.filter((at) => at % HEAVY === 0).map((at) => SHORE + at * INTERVAL),
    ),
    land: linesAt(cut, SHORE),
    meadow: linesAt(cut, 0.52),
    shore: linesAt(cells, SHORE),
    woods: linesAt(cut, 0.63),
  };
};

type Corner = { x: number; y: number; height: number };

const heightsOf = (
  { height, width, x, y }: Box,
  step: number,
): readonly (readonly Corner[])[] =>
  Array.from({ length: height / step + 1 }, (_, row) =>
    Array.from({ length: width / step + 1 }, (__, column) => {
      const at = { x: x + column * step, y: y + row * step };
      return { ...at, height: heightAt(at.x, at.y) };
    }),
  );

const surrounded = (
  rows: readonly (readonly Corner[])[],
): readonly (readonly Corner[])[] => {
  const sunk = (corner: Corner) => ({ ...corner, height: -1e9 });
  const ends = <T>(all: readonly T[], end: (one: T) => T) => [
    ...all.slice(0, 1).map(end),
    ...all,
    ...all.slice(-1).map(end),
  ];
  return ends(rows, (row) => row.map(sunk)).map((row) => ends(row, sunk));
};

/** A square of the grid. */
type Cell = {
  /** Clockwise. */
  corners: readonly [Corner, Corner, Corner, Corner];
  lowest: number;
  highest: number;
};

const cellsOf = (rows: readonly (readonly Corner[])[]): readonly Cell[] =>
  rows.slice(1).flatMap((below, row) =>
    below.slice(1).flatMap((c, column): Cell[] => {
      const a = rows[row]?.[column];
      const b = rows[row]?.[column + 1];
      const d = below[column];
      return a === undefined || b === undefined || d === undefined
        ? []
        : [
            {
              corners: [a, b, c, d],
              highest: Math.max(a.height, b.height, c.height, d.height),
              lowest: Math.min(a.height, b.height, c.height, d.height),
            },
          ];
    }),
  );

/**
 * The lines at `level`, each one stroke from end to end or around: a line has
 * the higher land on the same side all along, so each cell's piece of it ends
 * where a neighbor's starts.
 */
const linesAt = (cells: readonly Cell[], level: number): string => {
  // Few cells have any one line in them, and looking closer is slow.
  const next = new Map(
    cells
      .filter(({ highest, lowest }) => lowest < level && level <= highest)
      .flatMap(({ corners }) => piecesOf(corners, level)),
  );
  const ends = new Set(next.values());
  const starts = [...next.keys()].filter((point) => !ends.has(point));
  const lines: string[] = [];
  // Those that end at the box first, and then the ones that close.
  for (const start of [...starts, ...next.keys()]) {
    const line: string[] = [];
    let at: string | undefined = start;
    while (at !== undefined && next.has(at)) {
      const to = next.get(at);
      line.push(at);
      next.delete(at);
      at = to;
    }
    if (line.length > 0) {
      lines.push(`M${line.join(" ")}${at === start ? "Z" : ` ${at ?? ""}`}`);
    }
  }
  return lines.join("");
};

/** The pieces of the lines at `level` in `cell`, from point to point. */
const piecesOf = (
  corners: Cell["corners"],
  level: number,
): readonly [string, string][] => {
  const crossings = corners.flatMap((from, at) => {
    const to = corners[(at + 1) % corners.length] ?? from;
    const falls = from.height >= level;
    return falls === to.height >= level
      ? []
      : [{ falls, point: crossing(from, to, level) }];
  });
  return crossings.flatMap(({ falls, point }, at): [string, string][] => {
    const to = crossings[(at + 1) % crossings.length];
    return falls && to !== undefined && to.point !== point
      ? [[point, to.point]]
      : [];
  });
};

/** Where `level` is between two corners, the same from either cell. */
const crossing = (one: Corner, two: Corner, level: number): string => {
  const [from, to] = one.height < two.height ? [one, two] : [two, one];
  const along = (level - from.height) / (to.height - from.height);
  const x = from.x + along * (to.x - from.x);
  const y = from.y + along * (to.y - from.y);
  return `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;
};
