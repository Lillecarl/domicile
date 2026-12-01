/**
 * A package policy change as `approve` shows it: one sentence for each entry
 * added, removed or changed, with its why and what to check, instead of the
 * JSON diff. Every key of a policy has a describer here, or says it isn't a
 * security matter, so a new kind of policy entry can't be added without
 * saying how an approver reads it.
 */
import { z } from "zod";

import type { AddedLine } from "./added-line";
import type { Capability } from "./capabilities";
import { CAPABILITIES, capabilitiesOf, packageOf } from "./capabilities";
import type { ChangedContent } from "./changed-content";
import { endpointsIn as endpointsOnLine } from "./endpoints";
import { PACKAGE_POLICY } from "./policy-file";

type PackagePolicy = z.infer<typeof PACKAGE_POLICY>;

/** What this reads of a package.json: its policy, if it has one. */
const MANIFEST = z.object({ policy: PACKAGE_POLICY.optional() });

/** One entry of a package's policy, added, removed or changed. */
export type PolicyChange = {
  /** The policy key the entry is under, such as `capabilities`. */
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
};

/** Each changed package's policy changes. */
export type PackagePolicyChanges = {
  /** The package's root, `.` for the repository's. */
  readonly root: string;
  readonly path: string;
  readonly changes: readonly PolicyChange[];
};

type Context = { readonly root: string; readonly added: readonly AddedLine[] };

/** Reads one key's changes between a package's policy before and after. */
type Describer = (
  before: PackagePolicy,
  after: PackagePolicy,
  context: Context,
) => PolicyChange[];

const CAPABILITY_TITLES: Readonly<
  Record<Capability, { readonly may: string; readonly not: string }>
> = {
  "dynamic-global": {
    may: "May reach globals by a computed name",
    not: "No longer reaches globals by a computed name",
  },
  environment: {
    may: "May read environment variables",
    not: "No longer reads environment variables",
  },
  network: { may: "May use the network", not: "No longer uses the network" },
  process: { may: "May run programs", not: "No longer runs programs" },
};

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

const capabilities: Describer = (before, after, context) =>
  CAPABILITIES.flatMap((capability): PolicyChange[] => {
    const was = before.capabilities?.[capability];
    const is = after.capabilities?.[capability];
    const titles = CAPABILITY_TITLES[capability];
    if (was === is) {
      return [];
    } else if (was === undefined) {
      return [
        {
          check: "Is the why true, and does the package need it?",
          key: "capabilities",
          op: "added",
          title: `${titles.may} (${capability})`,
          where: whereIn(context, ({ line, path }) =>
            capabilitiesOf(path, line).includes(capability),
          ),
          why: is ?? "",
        },
      ];
    } else if (is === undefined) {
      return [
        {
          key: "capabilities",
          op: "removed",
          title: `${titles.not} (${capability})`,
          was,
        },
      ];
    } else {
      return [
        {
          check: "Is the new why true?",
          key: "capabilities",
          op: "changed",
          title: `${titles.may} (${capability}), for a new reason`,
          was,
          why: is,
        },
      ];
    }
  });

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
            title: "Which files build this address changed",
            was: filesText(was.files),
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

/**
 * How each policy key reads, or `undefined` for one that only explains code
 * layout and is no security matter. The type requires every key, so adding one
 * to the schema means saying here how an approver reads it.
 */
const DESCRIBERS: {
  readonly [K in keyof Required<PackagePolicy>]: Describer | undefined;
} = {
  capabilities,
  clusterReason: undefined,
  endpoints,
  files,
  layer: undefined,
  layerExceptions: undefined,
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
): { changes: PolicyChange[] } | { error: string } => {
  const before = readPolicyOf(content.before);
  if ("error" in before) {
    return before;
  }
  const after = readPolicyOf(content.after);
  if ("error" in after) {
    return after;
  }
  const context = { added, root };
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
): PolicyChange[] => {
  const read = readPolicyChange(root, content, added);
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
): PackagePolicyChanges[] =>
  contents
    .filter(({ path }) => /(?:^|\/)package\.json$/u.test(path))
    .flatMap((content) => {
      const root = rootOfManifest(content.path);
      const changes = describePolicyChange(root, content, added);
      return changes.length === 0
        ? []
        : [{ changes, path: content.path, root }];
    });
