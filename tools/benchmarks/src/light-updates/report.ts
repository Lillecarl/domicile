import type { Condition } from "./plan";
import { nameOf } from "./plan";

/** What was measured while `condition` held. */
export type Sample = {
  readonly condition: Condition;
  /** The pass it was in: it is compared with that pass's static sample. */
  readonly pass: number;
  /** Each command's share of the render engine, as in `busyBetween`. */
  readonly renderBusy: Readonly<Record<string, number>>;
  /** The processor package's power, absent where it can't be read. */
  readonly packageWatts?: number;
  /** Frames a second on each output, absent where they can't be counted. */
  readonly framesPerSecond?: Readonly<Record<string, number>>;
  /** Cores' worth of processor time, everything on the computer counted. */
  readonly cpuCores: number;
};

/** The middle, lowest and highest of a condition's samples. */
type Spread = {
  readonly median: number;
  readonly min: number;
  readonly max: number;
};

export type Row = {
  readonly condition: string;
  readonly renderBusy: Spread;
  readonly cpuCores: Spread;
  readonly packageWatts?: Spread;
  /** Package power over the same pass's static sample. */
  readonly wattsOverStatic?: Spread;
  readonly framesPerSecond?: Spread;
};

/** One row a condition, in the order they were first measured. */
export const rowsOf = (samples: readonly Sample[]): Row[] =>
  [...new Set(samples.map(({ condition }) => nameOf(condition)))].map(
    (condition) => {
      const of = samples.filter(
        (sample) => nameOf(sample.condition) === condition,
      );
      const packageWatts = spreadOf(of.map((sample) => sample.packageWatts));
      const wattsOverStatic = spreadOf(
        of.map((sample) => wattsOver(sample, staticOf(samples, sample.pass))),
      );
      const framesPerSecond = spreadOf(
        of.map((sample) =>
          sample.framesPerSecond === undefined
            ? undefined
            : total(sample.framesPerSecond),
        ),
      );
      return {
        condition,
        cpuCores: spread(of.map(({ cpuCores }) => cpuCores)),
        renderBusy: spread(of.map(({ renderBusy }) => total(renderBusy))),
        ...(packageWatts !== undefined && { packageWatts }),
        ...(wattsOverStatic !== undefined && { wattsOverStatic }),
        ...(framesPerSecond !== undefined && { framesPerSecond }),
      };
    },
  );

/** `rows` as a markdown table: each middle value, then its range. */
export const markdown = (rows: readonly Row[]): string =>
  [
    "| Changing | Render engine | Package power | Over static | Frames a second | Processor |",
    "|---|---:|---:|---:|---:|---:|",
    ...rows.map((row) =>
      [
        "",
        row.condition,
        cell(row.renderBusy, (share) => `${(share * 100).toFixed(2)}%`),
        cell(row.packageWatts, watts),
        cell(row.wattsOverStatic, watts),
        cell(row.framesPerSecond, (rate) => rate.toFixed(1)),
        cell(row.cpuCores, (cores) => `${(cores * 100).toFixed(1)}%`),
        "",
      ]
        .join(" | ")
        .trim(),
    ),
  ].join("\n");

const watts = (value: number): string => `${value.toFixed(2)} W`;

const cell = (
  of: Spread | undefined,
  written: (value: number) => string,
): string =>
  of === undefined
    ? "not measured"
    : `${written(of.median)} (${written(of.min)} to ${written(of.max)})`;

const staticOf = (samples: readonly Sample[], pass: number): Sample => {
  const found = samples.find(
    (sample) => sample.pass === pass && sample.condition.length === 0,
  );
  if (found === undefined) {
    throw new Error(`pass ${pass.toString()} has no static sample`);
  } else {
    return found;
  }
};

const wattsOver = (sample: Sample, baseline: Sample): number | undefined =>
  sample.packageWatts === undefined || baseline.packageWatts === undefined
    ? undefined
    : sample.packageWatts - baseline.packageWatts;

const total = (of: Readonly<Record<string, number>>): number =>
  Object.values(of).reduce((sum, value) => sum + value, 0);

/** The spread of `values`, or `undefined` unless every one was measured. */
const spreadOf = (
  values: readonly (number | undefined)[],
): Spread | undefined => {
  const measured = values.filter((value) => value !== undefined);
  return measured.length === values.length ? spread(measured) : undefined;
};

const spread = (values: readonly number[]): Spread => {
  const sorted = values.toSorted((a, b) => a - b);
  const [low, high] = [
    sorted[Math.floor((sorted.length - 1) / 2)],
    sorted[Math.ceil((sorted.length - 1) / 2)],
  ];
  if (low === undefined || high === undefined) {
    throw new Error("a condition has no samples");
  } else {
    return {
      max: Math.max(...sorted),
      median: (low + high) / 2,
      min: Math.min(...sorted),
    };
  }
};
