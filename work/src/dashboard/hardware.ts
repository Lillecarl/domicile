// The computers checks are tested on: a list in one issue's body, so the page
// and agents share it.

export type Hardware = { name: string; spec: string };

const LINE = /^- \*\*([^*]+)\*\*( \(default\))?: (.*?)\s*$/;

/** The hardware a body lists, the default first. */
export const parseHardware = (body: string): Hardware[] => {
  const listed = body.split("\n").flatMap((line) => {
    const m = LINE.exec(line);
    return m === null
      ? []
      : [{ name: m[1] ?? "", preset: m[2] !== undefined, spec: m[3] ?? "" }];
  });
  return listed
    .toSorted((a, b) => Number(b.preset) - Number(a.preset))
    .map(({ name, spec }) => ({ name, spec }));
};

/** `body` with one more; `undefined` when that name is listed already. */
export const addHardware = (body: string, { name, spec }: Hardware) => {
  // `*` and `·` would end the name here and in a log entry.
  const kept = oneLine(name.replace(/[*·]/g, " "));
  const lines = body.split("\n");
  const last = lines.findLastIndex((line) => LINE.test(line));
  return parseHardware(body).some((h) => h.name === kept)
    ? undefined
    : lines
        .toSpliced(last + 1, 0, `- **${kept}**: ${oneLine(spec)}`)
        .join("\n");
};

const oneLine = (typed: string) => typed.replace(/\s+/g, " ").trim();
