/**
 * A package policy change as `approve` shows it: one sentence for each entry
 * added, removed or changed, with its why and what to check, instead of the
 * JSON diff. Every key of a policy has a describer here, or says it isn't a
 * security matter, so a new kind of policy entry can't be added without
 * saying how an approver reads it.
 */

import { z } from "zod";
import type { AddedLine } from "./added-line";
import type { ChangedContent } from "./changed-content";
import { ANY_SERVICE, serviceKey } from "./dbus-services";
import { endpointsIn as endpointsOnLine } from "./endpoints";
import { inPackage, packageOf } from "./package-of";
import { PACKAGE_POLICY } from "./package-policy";
import type { List } from "./use";
import { COMPUTED, isCodeList } from "./use";
import type { PlacedUse } from "./uses";

type PackagePolicy = z.infer<typeof PACKAGE_POLICY>;

/** One entry of a list, or the network. */
type ListEntry = NonNullable<PackagePolicy["network"]>;

/** What this reads of a package.json: its policy, if it has one. */
const MANIFEST = z.object({ policy: PACKAGE_POLICY.optional() });

/** One entry of a package's policy, added, removed or changed. */
export type PolicyChange = {
  /** The policy key the entry is under, such as `env`. */
  readonly key: string;
  readonly op: "added" | "removed" | "changed";
  /** What the package may now do, or no longer does, as a sentence. */
  readonly title: string;
  /** The entry itself, when the title doesn't name it: an address. */
  readonly entry?: string;
  /** Why the package needs it, now. */
  readonly why?: string;
  /** Why it needed it, before. */
  readonly was?: string;
  /** What an approver checks before signing. */
  readonly check?: string;
  /** Lines the change adds that use it: `path:line  text`. */
  readonly where?: readonly string[];
  /**
   * Only fewer files, or fewer uses in them: like a removal, it grants
   * nothing new, so it needs no approval.
   */
  readonly narrows?: true;
  /**
   * When an entry's files changed: only the files whose count changed, each
   * with its count before and after (none when it wasn't, or isn't, listed).
   */
  readonly files?: readonly FileCountChange[];
  /** How many of its files kept their count, which `files` leaves out. */
  readonly unchangedFiles?: number;
};

/** One file of an entry's files whose count changed. */
export type FileCountChange = {
  readonly file: string;
  readonly was?: number;
  readonly is?: number;
};

/** Each changed package's policy changes. */
export type PackagePolicyChanges = {
  /** The package's root, `.` for the repository's. */
  readonly root: string;
  readonly path: string;
  readonly changes: readonly PolicyChange[];
};

type Context = {
  readonly root: string;
  readonly added: readonly AddedLine[];
  /** Each use the package's code has at the change's head. */
  readonly uses: readonly PlacedUse[];
};

/** Reads one key's changes between a package's policy before and after. */
type Describer = (
  before: PackagePolicy,
  after: PackagePolicy,
  context: Context,
) => PolicyChange[];

const KIND_TITLES: Readonly<Record<string, string>> = {
  "": "Names an address, whose kind nobody has picked yet",
  "build-only": "Reaches an address only while building",
  fetched: "May fetch, in the background",
  "not-fetched": "Names an address it never fetches",
  opened: "May open as a page",
};

const KIND_CHECKS: Readonly<Record<string, string>> = {
  "": "The tree test refuses an endpoint without a kind: pick one.",
  "build-only": "Is it reached only while building, never by a desktop?",
  fetched:
    "Is it the desktop's own request, to a host you trust, and is the address fixed, with nothing a user or page controls in it?",
  "not-fetched": "Is it only text, never requested?",
  opened: "Is it only ever handed to Domicile's open path?",
};

/** Where `added` lines of the package use something, as `path:line  text`. */
const whereIn = (
  { added, root }: Context,
  uses: (line: AddedLine) => boolean,
): string[] => {
  const roots = root === "." ? [] : [root];
  return added
    .filter(
      (line) =>
        (root === "." || packageOf(line.path, roots) === root) && uses(line),
    )
    .map(
      ({ line, number, path }) =>
        `${path}${number === undefined ? "" : `:${number}`}  ${line.trim()}`,
    );
};

/** Each key added, removed or changed between two records. */
const keyed = <T>(
  before: Readonly<Record<string, T>> | undefined,
  after: Readonly<Record<string, T>> | undefined,
): { key: string; was?: T; is?: T }[] =>
  [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
    .sort()
    .flatMap((key) => {
      const was = before?.[key];
      const is = after?.[key];
      return JSON.stringify(was) === JSON.stringify(is)
        ? []
        : [
            {
              key,
              ...(was === undefined ? {} : { was }),
              ...(is === undefined ? {} : { is }),
            },
          ];
    });

/** Where the package's code uses what `wanted` picks, as `path:line  text`. */
const using = (
  { uses }: Context,
  wanted: (use: PlacedUse) => boolean,
): string[] =>
  uses
    .filter(wanted)
    .map((use) => `${use.path}:${use.line}  ${use.text}`)
    .filter((line, index, lines) => lines.indexOf(line) === index);

/** How a list's entries read: named, and named at run time. */
const LIST_TITLES: Readonly<
  Record<
    List,
    {
      readonly may: (entry: string) => string;
      readonly not: (entry: string) => string;
      readonly check: string;
    }
  >
> = {
  env: {
    check:
      "Is the why true, and does the package need this variable? A secret in it must go nowhere it doesn't have to.",
    may: (entry) =>
      entry === COMPUTED
        ? "May read environment variables it names at run time"
        : `May read the environment variable ${entry}`,
    not: (entry) =>
      entry === COMPUTED
        ? "No longer reads environment variables it names at run time"
        : `No longer reads the environment variable ${entry}`,
  },
  eval: {
    check:
      "Find what string it runs and where it comes from. It must never come from the network, a page, a file or user input.",
    may: () => "May run code from a string",
    not: () => "No longer runs this code from a string",
  },
  exposesHost: {
    check:
      "Whatever code it runs gets the whole process through this. Is that code the package's job to run, as an app is the Electron host's, or are they checked views, as the sandbox's compartments get? Only the Electron host's host-hand-offs.ts and the sandbox's host-globals.ts may: the gate refuses it in any other file. Until refuse mode, the sandbox gives this file all the authority `eval` gives: the whole process.",
    may: () => "May give process, fs or Module to code it runs",
    not: () => "No longer gives this to code it runs",
  },
  globals: {
    check:
      "Which globals can the computed name be? None of them may reach the network, programs or the environment.",
    may: () => "May reach a global by a computed name",
    not: () => "No longer reaches this global by a computed name",
  },
  loadsCode: {
    check:
      "Find what code it loads and where that comes from. It must never come from the network, a page, a file anyone else can write or user input. Until refuse mode, the sandbox gives this file all the authority `eval` gives: the whole process.",
    may: () => "May load code from a place the gate can't follow",
    not: () => "No longer loads this code",
  },
  native: {
    check:
      "Native code and the raw process can do anything, beyond every other check. Is there no way to do this without it? Until refuse mode, the sandbox gives this file all the authority `eval` gives: the whole process.",
    may: () => "May use native code or the raw process",
    not: () => "No longer uses this native code or raw process",
  },
  patchesShared: {
    check:
      "What does it change, and could another file's code now run differently? It must change nothing a check depends on. Until refuse mode, the sandbox gives this file all the authority `eval` gives: the whole process.",
    may: () => "May change what every file shares",
    not: () => "No longer changes this",
  },
  programs: {
    check:
      "Is the why true, and does the package need to start it? Check what it is given: nothing a page or the network controls may reach its arguments unchecked.",
    may: (entry) => `May ${started(entry, "start", "call")}`,
    not: (entry) => `No longer ${started(entry, "starts", "calls")}`,
  },
  reflection: {
    check:
      "What does it read, and what does it do with it? A prototype or constructor must reach no code runner, and a stack frame no loader. Until refuse mode, the sandbox gives this file all the authority `eval` gives: the whole process.",
    may: () => "May read a prototype, constructor or stack frame",
    not: () => "No longer reads this",
  },
};

/** What `entry` of `programs` is, as `starts` a program or `calls` a D-Bus service that may. */
const started = (entry: string, starts: string, calls: string): string => {
  if (entry === COMPUTED) {
    return `${starts} programs it names at run time`;
  } else if (entry === ANY_SERVICE) {
    return `${calls} a D-Bus service it names at run time, which may start programs`;
  } else if (serviceKey(entry) === "programs") {
    return `${calls} ${entry} over D-Bus, which can start any program`;
  } else {
    return `${starts} the program ${entry}`;
  }
};

/** The extra check for a name built at run time: it could be anything. */
const COMPUTED_CHECK =
  " It names what it uses at run time, so read each use: what can the name be, and who picks it?";

/** Whether `use` is a use of `entry` in `key`. */
const isUseOf = (key: List, entry: string) => (use: PlacedUse) =>
  use.key === key && use.entry === entry;

/** How one entry of a list, or the network, reads to an approver. */
type EntryTitles = {
  readonly may: string;
  readonly not: string;
  readonly check: string;
};

/**
 * One entry's changes, from `was` to `is`: added, removed, or given a new why
 * or files. `shown` is the entry itself, when its title doesn't name it, and
 * `isUse` picks its uses.
 */
const entryChanges = (
  key: string,
  shown: { readonly entry?: string },
  titles: EntryTitles,
  isUse: (use: PlacedUse) => boolean,
  context: Context,
  was: ListEntry | undefined,
  is: ListEntry | undefined,
): PolicyChange[] => {
  if (was === undefined && is !== undefined) {
    return [
      {
        ...shown,
        check: titles.check,
        key,
        op: "added",
        title: `${titles.may}, in ${filesText(is.files)}`,
        where: using(context, isUse),
        why: is.why,
      },
    ];
  } else if (is === undefined && was !== undefined) {
    return [{ ...shown, key, op: "removed", title: titles.not, was: was.why }];
  } else if (was !== undefined && is !== undefined) {
    return [
      ...(was.why === is.why
        ? []
        : [
            {
              ...shown,
              check: "Is the new why true?",
              key,
              op: "changed" as const,
              title: `${titles.may}, for a new reason`,
              was: was.why,
              why: is.why,
            },
          ]),
      ...(JSON.stringify(was.files) === JSON.stringify(is.files)
        ? []
        : [
            {
              ...shown,
              check: `Read each use in these files. ${titles.check}`,
              key,
              op: "changed" as const,
              ...(narrows(was.files, is.files)
                ? {
                    narrows: true as const,
                    title: `${titles.may}, in fewer files or less often`,
                  }
                : {
                    title: `${titles.may}: which files, and how often, changed`,
                  }),
              was: filesText(was.files),
              ...filesDiff(was.files, is.files),
              where: using(
                context,
                (use) =>
                  isUse(use) &&
                  is.files[inPackage(use.path, context.root)] !== undefined,
              ),
              why: filesText(is.files),
            },
          ]),
    ];
  } else {
    return [];
  }
};

/** A list's changes: each entry added, removed, or given a new why or files. */
const list =
  (key: List): Describer =>
  (before, after, context) =>
    keyed(before[key], after[key]).flatMap(({ is, key: entry, was }) => {
      const titles = LIST_TITLES[key];
      return entryChanges(
        key,
        // A code list's or globals entry is its code, which the title can't hold.
        isCodeList(key) || key === "globals" ? { entry } : {},
        {
          check: `${titles.check}${entry === COMPUTED ? COMPUTED_CHECK : ""}`,
          may: titles.may(entry),
          not: titles.not(entry),
        },
        isUseOf(key, entry),
        context,
        was,
        is,
      );
    });

const network: Describer = (before, after, context) =>
  JSON.stringify(before.network) === JSON.stringify(after.network)
    ? []
    : entryChanges(
        "network",
        {},
        {
          check:
            "Is the why true, and does the package need the network here? Each address it names is listed under endpoints.",
          may: "May use the network",
          not: "No longer uses the network",
        },
        (use) => use.key === "network",
        context,
        before.network,
        after.network,
      );

/** Whether `is` lists only files `was` lists, each at most as often. */
const narrows = (
  was: Readonly<Record<string, number>> | undefined,
  is: Readonly<Record<string, number>> | undefined,
) =>
  Object.entries(is ?? {}).every(
    ([file, count]) => count <= (was?.[file] ?? 0),
  );

/** The files whose count differs between `was` and `is`, by name. */
const filesDiff = (
  was: Readonly<Record<string, number>> | undefined,
  is: Readonly<Record<string, number>> | undefined,
): { files: FileCountChange[]; unchangedFiles: number } => {
  const names = [
    ...new Set([...Object.keys(was ?? {}), ...Object.keys(is ?? {})]),
  ].sort();
  const files = names.flatMap((file): FileCountChange[] => {
    // Own keys only: a file named `toString` isn't Object's.
    const before =
      was !== undefined && Object.hasOwn(was, file) ? was[file] : undefined;
    const after =
      is !== undefined && Object.hasOwn(is, file) ? is[file] : undefined;
    return before === after
      ? []
      : [
          {
            file,
            ...(before === undefined ? {} : { was: before }),
            ...(after === undefined ? {} : { is: after }),
          },
        ];
  });
  return { files, unchangedFiles: names.length - files.length };
};

const filesText = (files: Readonly<Record<string, number>> | undefined) =>
  Object.entries(files ?? {})
    .map(([file, count]) => `${file} (${count})`)
    .join(", ");

const endpoints: Describer = (before, after, context) =>
  keyed(before.endpoints, after.endpoints).flatMap(
    ({ is, key, was }): PolicyChange[] => {
      const base = { entry: key, key: "endpoints" };
      if (was === undefined && is !== undefined) {
        return [
          {
            ...base,
            check: KIND_CHECKS[is.kind] ?? "",
            op: "added",
            title: KIND_TITLES[is.kind] ?? is.kind,
            where: whereIn(context, ({ line, path }) =>
              endpointsOnLine(path, line).includes(key),
            ),
            why: is.why,
          },
        ];
      } else if (is === undefined && was !== undefined) {
        return [
          {
            ...base,
            op: "removed",
            title: `No longer names this address (was: ${(KIND_TITLES[was.kind] ?? was.kind).toLowerCase()})`,
            was: was.why,
          },
        ];
      } else if (was !== undefined && is !== undefined) {
        const changes: PolicyChange[] = [];
        if (was.kind !== is.kind) {
          changes.push({
            ...base,
            check: `Does the new kind say truthfully what the desktop does with it? ${KIND_CHECKS[is.kind] ?? ""}`,
            op: "changed",
            title: `${KIND_TITLES[is.kind] ?? is.kind}, instead of: ${(KIND_TITLES[was.kind] ?? was.kind).toLowerCase()}`,
            was: was.why,
            why: is.why,
          });
        } else if (was.why !== is.why) {
          changes.push({
            ...base,
            check: "Is the new why true?",
            op: "changed",
            title: `${KIND_TITLES[is.kind] ?? is.kind}, for a new reason`,
            was: was.why,
            why: is.why,
          });
        }
        if (JSON.stringify(was.files) !== JSON.stringify(is.files)) {
          changes.push({
            ...base,
            check:
              "The host is built at run time: read each file's new uses of it.",
            op: "changed",
            ...(narrows(was.files, is.files)
              ? {
                  narrows: true as const,
                  title: "Fewer files build this address, or less often",
                }
              : { title: "Which files build this address changed" }),
            was: filesText(was.files),
            ...filesDiff(was.files, is.files),
            why: filesText(is.files),
          });
        }
        return changes;
      } else {
        return [];
      }
    },
  );

const files: Describer = (before, after) =>
  keyed(before.files, after.files).flatMap(
    ({ is, key, was }): PolicyChange[] => {
      const base = { entry: key, key: "files" };
      if (was === undefined && is !== undefined) {
        return [
          {
            ...base,
            check:
              "The gate can't read this file, only its hash: is it what the why says, from where it says?",
            op: "added",
            title: `May hold an unreadable file, sha256 ${is.sha256}`,
            why: is.why,
          },
        ];
      } else if (is === undefined && was !== undefined) {
        return [
          {
            ...base,
            op: "removed",
            title: "No longer holds this unreadable file",
            was: was.why,
          },
        ];
      } else if (was !== undefined && is !== undefined) {
        return [
          was.sha256 === is.sha256
            ? {
                ...base,
                check: "Is the new why true?",
                op: "changed",
                title: "Holds this unreadable file for a new reason",
                was: was.why,
                why: is.why,
              }
            : {
                ...base,
                check:
                  "The file itself changed: is the new one what the why says, from where it says?",
                op: "changed",
                title: `Holds a new version of this unreadable file, sha256 ${is.sha256}`,
                was: was.why,
                why: is.why,
              },
        ];
      } else {
        return [];
      }
    },
  );

/** How what a dependency may use reads: what it may now do, and the check. */
const DEPENDENCY_USES = {
  env: {
    check:
      "Read where the dependency reads it: does it need the variable, and does what it holds go nowhere it shouldn't?",
    may: (name: string) =>
      name === COMPUTED
        ? "read any environment variable"
        : `read the environment variable ${name}`,
  },
  eval: {
    check:
      "Read where the dependency runs code from a string or loads native code: what runs, and where does it come from? Nothing from the network, a page, a file or user input.",
    may: () => "run code from a string or load native code",
  },
  network: {
    check:
      "Read where the dependency uses the network: whom does it reach, and what does it send?",
    may: () => "use the network",
  },
  programs: {
    check:
      "Read where the dependency starts it: is it the program the why says, with arguments nothing a page or the network controls?",
    may: (name: string) =>
      name === COMPUTED ? "start any program" : `start the program ${name}`,
  },
} as const;

const dependencies: Describer = (before, after) =>
  keyed(before.dependencies, after.dependencies).flatMap(
    ({ is, key: name, was }) => {
      const uses = (
        grants: NonNullable<PackagePolicy["dependencies"]>[string] | undefined,
      ) =>
        Object.fromEntries([
          ...(["env", "programs"] as const).flatMap((key) =>
            Object.entries(grants?.[key] ?? {}).map(
              ([entry, { why }]) =>
                [JSON.stringify([key, entry]), why] as const,
            ),
          ),
          ...(["eval", "network"] as const).flatMap((key) => {
            const why = grants?.[key]?.why;
            return why === undefined
              ? []
              : [[JSON.stringify([key, ""]), why] as const];
          }),
        ]) as Record<string, string>;
      return keyed(uses(was), uses(is)).map(
        ({ is: why, key: use, was: wasWhy }): PolicyChange => {
          // Packed as JSON, which keeps any name whole, a NUL in it too.
          const [key, entry] = JSON.parse(use) as [
            keyof typeof DEPENDENCY_USES,
            string,
          ];
          const titles = DEPENDENCY_USES[key];
          const may = `Lets its dependency ${name} ${titles.may(entry)}`;
          const base = { entry: name, key: "dependencies" };
          if (why === undefined) {
            return {
              ...base,
              op: "removed",
              title: `No longer lets its dependency ${name} ${titles.may(entry)}`,
              ...(wasWhy === undefined ? {} : { was: wasWhy }),
            };
          } else if (wasWhy === undefined) {
            return {
              ...base,
              check: titles.check,
              op: "added",
              title: may,
              why,
            };
          } else {
            return {
              ...base,
              check: "Is the new why true?",
              op: "changed",
              title: `${may}, for a new reason`,
              was: wasWhy,
              why,
            };
          }
        },
      );
    },
  );

/**
 * How each policy key reads, or `undefined` for one that only explains code
 * layout and is no security matter. The type requires every key, so adding one
 * to the schema means saying here how an approver reads it.
 */
const DESCRIBERS: {
  readonly [K in keyof Required<PackagePolicy>]: Describer | undefined;
} = {
  clusterReason: undefined,
  dependencies,
  endpoints,
  env: list("env"),
  eval: list("eval"),
  exposesHost: list("exposesHost"),
  files,
  globals: list("globals"),
  layer: undefined,
  layerExceptions: undefined,
  loadsCode: list("loadsCode"),
  native: list("native"),
  network,
  patchesShared: list("patchesShared"),
  programs: list("programs"),
  reflection: list("reflection"),
  typeClusterReasons: undefined,
};

/**
 * The policy a package.json's text holds, `{}` for none, or why it doesn't
 * read: the text doesn't parse, or its policy has a key nobody describes.
 */
const readPolicyOf = (
  text: string | undefined,
): { policy: PackagePolicy } | { error: string } => {
  let json: unknown;
  try {
    json = JSON.parse(text ?? "{}");
  } catch (error) {
    return { error: String(error) };
  }
  const parsed = MANIFEST.safeParse(json);
  return parsed.success
    ? { policy: parsed.data.policy ?? {} }
    : { error: parsed.error.message };
};

/**
 * The changes to the policy of one package.json, or why either side doesn't
 * read.
 */
export const readPolicyChange = (
  root: string,
  content: ChangedContent,
  added: readonly AddedLine[],
  uses: readonly PlacedUse[] = [],
): { changes: PolicyChange[] } | { error: string } => {
  const before = readPolicyOf(content.before);
  if ("error" in before) {
    return before;
  }
  const after = readPolicyOf(content.after);
  if ("error" in after) {
    return after;
  }
  const context = { added, root, uses };
  return {
    changes: Object.values(DESCRIBERS).flatMap((describe) =>
      describe === undefined
        ? []
        : describe(before.policy, after.policy, context),
    ),
  };
};

/**
 * The changes to the policy of one package.json, as an approver reads them.
 * One that doesn't read throws: approve shows no report rather than leave a
 * change out.
 */
export const describePolicyChange = (
  root: string,
  content: ChangedContent,
  added: readonly AddedLine[],
  uses: readonly PlacedUse[] = [],
): PolicyChange[] => {
  const read = readPolicyChange(root, content, added, uses);
  if ("error" in read) {
    throw new Error(`${content.path}'s policy doesn't read: ${read.error}`);
  }
  return read.changes;
};

/** The package a package.json at `path` is the manifest of, `.` for the repository's. */
export const rootOfManifest = (path: string): string => {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "." : path.slice(0, slash);
};

/** Each changed package.json's policy changes, leaving out those with none. */
export const policyChanges = (
  contents: readonly ChangedContent[],
  added: readonly AddedLine[],
  uses: ReadonlyMap<string, readonly PlacedUse[]> = new Map(),
): PackagePolicyChanges[] =>
  contents
    .filter(({ path }) => /(?:^|\/)package\.json$/u.test(path))
    .flatMap((content) => {
      const root = rootOfManifest(content.path);
      const changes = describePolicyChange(
        root,
        content,
        added,
        uses.get(root),
      );
      return changes.length === 0
        ? []
        : [{ changes, path: content.path, root }];
    });
