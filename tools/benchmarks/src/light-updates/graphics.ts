/** How far one user of a graphics card has got on its render engine. */
export type Client = {
  /** The process's name, such as `chrome`. */
  readonly command: string;
  /** The time or cycles spent. */
  readonly spent: bigint;
  /** What `spent` is out of, where the driver counts cycles. */
  readonly total?: bigint;
};

/** Clients by card and client id, so a shared file counts once. */
export type Clients = ReadonlyMap<string, Client>;

/** What each driver calls its render engine: Intel, AMD, and most others. */
const TIMED = ["render", "gfx", "gpu"];

/**
 * The client a `/proc/<pid>/fdinfo/<fd>` describes, or `undefined` for a file
 * that is no graphics card's. See the kernel's `drm-usage-stats.rst`.
 */
export const parseClient = (
  text: string,
  command: string,
): readonly [key: string, client: Client] | undefined => {
  const fields = new Map(
    text.split("\n").flatMap((line) => {
      const colon = line.indexOf(":");
      return colon === -1
        ? []
        : [[line.slice(0, colon), line.slice(colon + 1).trim()] as const];
    }),
  );
  const id = fields.get("drm-client-id");
  const timed = TIMED.map((name) => fields.get(`drm-engine-${name}`)).find(
    (time) => time !== undefined,
  );
  const cycles = fields.get("drm-cycles-rcs");
  const total = fields.get("drm-total-cycles-rcs");
  const key = `${fields.get("drm-pdev") ?? ""} ${id ?? ""}`;
  if (id === undefined) {
    return undefined;
  } else if (timed !== undefined) {
    return [key, { command, spent: BigInt(timed.replace(/ ns$/, "")) }];
  } else if (cycles !== undefined && total !== undefined) {
    return [key, { command, spent: BigInt(cycles), total: BigInt(total) }];
  } else {
    return undefined;
  }
};

/**
 * The share of the time from `before` to `after`, `nanoseconds` later, that
 * each command kept the render engine busy.
 */
export const busyBetween = (
  before: Clients,
  after: Clients,
  nanoseconds: number,
): Readonly<Record<string, number>> => {
  const shares = [...after].map(([key, { command, spent, total }]) => {
    const start = before.get(key);
    const over =
      total === undefined
        ? nanoseconds
        : Number(total - (start?.total ?? total));
    // A client from after the start of a counter in cycles has no total to
    // compare with, so it counts from the next measurement on.
    return {
      command,
      share: over === 0 ? 0 : Number(spent - (start?.spent ?? 0n)) / over,
    };
  });
  return Object.fromEntries(
    Object.entries(Object.groupBy(shares, ({ command }) => command)).map(
      ([command, of = []]) => [
        command,
        of.reduce((sum, { share }) => sum + share, 0),
      ],
    ),
  );
};
