/**
 * What each package's code uses (./uses), as its policy lists it, and the
 * gate's findings for code that uses something its package's policy does not
 * list.
 */
import type { Finding } from "./finding";
import { HOST_EXPOSERS } from "./host-exposers";
import { inPackage, packageOf } from "./package-of";
import type { ListEntry, PackagePolicy, Policy } from "./policy";
import type { List } from "./use";
import { COMPUTED } from "./use";
import type { PlacedUse } from "./uses";

/** The lists, in the order a policy holds them. */
export const LISTS: readonly List[] = [
  "env",
  "eval",
  "exposesHost",
  "globals",
  "loadsCode",
  "native",
  "patchesShared",
  "programs",
  "reflection",
];

/** One package's uses, as its policy holds them. */
export type PackageUses = {
  -readonly [K in List]?: Record<string, ListEntry>;
} & { network?: ListEntry };

const byKey = <T>([a]: [string, T], [b]: [string, T]): number =>
  a < b ? -1 : 1;

/** How many uses each file has, sorted by file, as a policy holds them. */
const counts = (files: ReadonlyMap<string, number>): Record<string, number> =>
  Object.fromEntries([...files].sort(byKey));

/**
 * Each package's uses among `uses` (every use in the tree), as its policy
 * holds them, with each why taken from `listed`. A new entry's why is empty,
 * which the tree test refuses until someone writes it.
 */
export const useMap = (
  uses: readonly PlacedUse[],
  roots: readonly string[],
  listed: Policy = {},
): Record<string, PackageUses> => {
  // Package, then list, then entry, then file, then how many uses it has there.
  const used = new Map<string, Map<List, Map<string, Map<string, number>>>>();
  // Package, then file, then how many uses of the network it has there.
  const network = new Map<string, Map<string, number>>();
  for (const use of uses) {
    const root = packageOf(use.path, roots);
    const file = inPackage(use.path, root);
    if (use.key === "network") {
      const files = network.get(root) ?? new Map<string, number>();
      network.set(root, files.set(file, (files.get(file) ?? 0) + 1));
    } else {
      const lists = used.get(root) ?? new Map();
      const entries = lists.get(use.key) ?? new Map();
      const files = entries.get(use.entry) ?? new Map<string, number>();
      files.set(file, (files.get(file) ?? 0) + 1);
      used.set(root, lists.set(use.key, entries.set(use.entry, files)));
    }
  }
  return Object.fromEntries(
    [...new Set([...used.keys(), ...network.keys()])].sort().map((root) => {
      const kept: PackageUses = {};
      for (const key of LISTS) {
        const entries = used.get(root)?.get(key);
        if (entries !== undefined) {
          kept[key] = Object.fromEntries(
            [...entries].sort(byKey).map(([entry, files]) => [
              entry,
              {
                files: counts(files),
                why: listed[root]?.[key]?.[entry]?.why ?? "",
              },
            ]),
          );
        }
      }
      const files = network.get(root);
      if (files !== undefined) {
        kept.network = {
          files: counts(files),
          why: listed[root]?.network?.why ?? "",
        };
      }
      return [root, kept];
    }),
  );
};

/** The finding's rule for each list, and what its entries are called. */
const RULES: Readonly<
  Record<List | "network", { readonly rule: string; readonly thing: string }>
> = {
  env: { rule: "new-env", thing: "environment variable" },
  eval: { rule: "new-eval", thing: "call that runs code from a string" },
  exposesHost: {
    rule: "new-host-exposure",
    thing: "host object given to code it runs",
  },
  globals: { rule: "new-global", thing: "global reached by a computed name" },
  loadsCode: {
    rule: "new-code-load",
    thing: "load of code from a place the gate can't follow",
  },
  native: {
    rule: "new-native",
    thing: "use of native code or the raw process",
  },
  network: { rule: "new-network", thing: "use of the network" },
  patchesShared: {
    rule: "new-shared-patch",
    thing: "change to what every file shares",
  },
  programs: { rule: "new-program", thing: "program" },
  reflection: {
    rule: "new-reflection",
    thing: "read of a prototype, constructor or stack frame",
  },
};

/** Whether a policy may list `exposesHost` for the file at `path`. */
const mayExposeHost = (path: string): boolean => HOST_EXPOSERS.has(path);

/**
 * How many uses of `use`'s entry `policy` allows in the file at `file`:
 * `undefined` for an entry it doesn't list, or doesn't list for that file,
 * and for host power handed on outside the Electron host.
 */
const allowed = (
  policy: PackagePolicy | undefined,
  use: PlacedUse,
  file: string,
): number | undefined =>
  use.key === "exposesHost" && !mayExposeHost(use.path)
    ? undefined
    : (use.key === "network" ? policy?.network : policy?.[use.key]?.[use.entry])
        ?.files[file];

/**
 * Flags each use among `uses` (every use in the changed files, at the head)
 * that `policy` doesn't list for its file, or that a file uses more often than
 * its policy counts: once per file and entry.
 */
export const useFindings = (
  uses: readonly PlacedUse[],
  roots: readonly string[],
  policy: Policy,
): Finding[] => {
  const counted = new Map<
    string,
    { readonly use: PlacedUse; readonly root: string; count: number }
  >();
  for (const use of uses) {
    const root = packageOf(use.path, roots);
    const entry = use.key === "network" ? "" : use.entry;
    const key = `${use.path}\0${use.key}\0${entry}`;
    const seen = counted.get(key);
    if (seen === undefined) {
      counted.set(key, { count: 1, root, use });
    } else {
      seen.count += 1;
    }
  }
  return [...counted.values()].flatMap(({ count, root, use }): Finding[] => {
    const file = inPackage(use.path, root);
    const limit = allowed(policy[root], use, file);
    if (limit !== undefined && count <= limit) {
      return [];
    }
    const { rule, thing } = RULES[use.key];
    const entry = use.key === "network" ? "" : use.entry;
    const what =
      use.key === "network"
        ? "uses the network"
        : `uses the ${thing} ${entry === COMPUTED ? "named at run time" : `\`${entry}\``}`;
    return [
      {
        path: use.path,
        rule,
        subject: `${root} ${use.key} ${entry}`,
        why: whyRefused({ count, limit, root, use, what }),
      },
    ];
  });
};

/** Why the gate refuses `use`, which `what` describes. */
const whyRefused = ({
  count,
  limit,
  root,
  use,
  what,
}: {
  readonly count: number;
  readonly limit: number | undefined;
  readonly root: string;
  readonly use: PlacedUse;
  readonly what: string;
}): string => {
  if (use.key === "exposesHost" && !mayExposeHost(use.path)) {
    return `${use.path}:${use.line} ${what}, which no policy may allow outside the Electron host's host-hand-offs.ts and the sandbox's host-globals.ts.`;
  } else if (limit === undefined) {
    return `${use.path}:${use.line} ${what}, which ${root}'s policy does not list for this file.`;
  } else {
    return `${use.path} ${what} ${count} times, and ${root}'s policy counts ${limit} for this file.`;
  }
};
