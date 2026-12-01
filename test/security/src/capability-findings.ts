import type { AddedLine } from "./added-line";
import type { Capability } from "./capabilities";
import { capabilitiesOf, packageOf } from "./capabilities";
import type { Finding } from "./finding";

/** Each package root's capabilities, from the capability policy. */
export type CapabilityMap = Readonly<Record<string, readonly Capability[]>>;

/** Each package's capabilities in `lines` (every line of the tree), as the capability policy holds them. */
export const capabilityMap = (
  lines: readonly AddedLine[],
  roots: readonly string[],
): Record<string, Capability[]> => {
  const used = new Map<string, Set<Capability>>();
  for (const { line, path } of lines) {
    for (const capability of capabilitiesOf(path, line)) {
      const root = packageOf(path, roots);
      used.set(root, (used.get(root) ?? new Set()).add(capability));
    }
  }
  return Object.fromEntries(
    [...used]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([root, capabilities]) => [root, [...capabilities].sort()]),
  );
};

/** Flags each added line that uses a capability `declared` does not give its package. */
export const capabilityFindings = (
  added: readonly AddedLine[],
  roots: readonly string[],
  declared: CapabilityMap,
): Finding[] => {
  const seen = new Set<string>();
  return added.flatMap(({ line, path }) => {
    const root = packageOf(path, roots);
    return capabilitiesOf(path, line)
      .filter((capability) => !(declared[root] ?? []).includes(capability))
      .filter((capability) => {
        const key = `${path}\0${capability}`;
        const fresh = !seen.has(key);
        seen.add(key);
        return fresh;
      })
      .map((capability) => ({
        path,
        rule: "new-capability",
        subject: `${root} ${capability}`,
        why: `${root} gains ${capability}, which the capability policy does not give it.`,
      }));
  });
};
