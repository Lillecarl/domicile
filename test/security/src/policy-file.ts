import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { CAPABILITIES } from "./capabilities";
import type { PackagePolicy, Policy } from "./policy";
import { runCommand } from "./run-command";

/**
 * Each package's policy is the `policy` key of the manifest of this name at the
 * package's root: its layer and clusters, which test/architecture checks, and
 * what its code uses (in the old format, its capabilities) and every network
 * address it names, which the gate checks and the engine will read at run
 * time.
 * See docs/PACKAGE-POLICY.md.
 */
export const POLICY_FILE = "package.json";

/** The path of the package.json holding the policy of the package at `root`. */
export const manifestOf = (root: string): string =>
  root === "." ? POLICY_FILE : `${root}/${POLICY_FILE}`;

/** What a desktop does with an endpoint. */
export const KINDS = [
  "fetched",
  "opened",
  "not-fetched",
  "build-only",
] as const;

/** How many uses of an entry each file has. */
const FILES = z.record(z.string(), z.number().int().positive());

/**
 * One entry of a list, or the network: why, and each file using it. The files
 * are optional, and the network may be a sentence, until the old format goes.
 */
const ENTRY = z.strictObject({ files: FILES.optional(), why: z.string() });

/**
 * One of the lists of what a package's code uses (`env`, `programs`, `eval`,
 * `globals`; see ./uses): each entry with why and each file using it. A name
 * built at run time is `{}`.
 */
const LIST = z.record(z.string(), ENTRY).optional();

/** One package's policy. See `PackagePolicy` in ./policy. */
export const PACKAGE_POLICY = z.strictObject({
  // The old format's capabilities, each with why the package needs it: empty
  // only for one the generator added, which the tree test refuses until
  // someone says why.
  capabilities: z.partialRecord(z.enum(CAPABILITIES), z.string()).optional(),
  // test/architecture's: written by hand, kept as they are here.
  clusterReason: z.string().optional(),
  endpoints: z
    .record(
      z.string(),
      z.strictObject({
        files: FILES.optional(),
        // Empty only for a new endpoint the generator added: the tree test
        // refuses it until someone picks one.
        kind: z.enum(KINDS).or(z.literal("")),
        why: z.string(),
      }),
    )
    .optional(),
  env: LIST,
  eval: LIST,
  // A file the gate would refuse to read (a binary, an encoded blob, a
  // minified or escaped line, a symlink), by its path in the package, pinned
  // to its contents, with why it has to be that way.
  files: z
    .record(
      z.string(),
      z.strictObject({
        sha256: z.string().regex(/^[0-9a-f]{64}$/u),
        why: z.string(),
      }),
    )
    .optional(),
  globals: LIST,
  layer: z.string().optional(),
  layerExceptions: z.record(z.string(), z.string()).optional(),
  // Why the package uses the network, and each file using it; where to is
  // `endpoints`.
  network: z.union([z.string(), ENTRY]).optional(),
  programs: LIST,
  typeClusterReasons: z.record(z.string(), z.string()).optional(),
});

/** What the gate reads of a package.json: its policy, if it has one. */
const MANIFEST = z.object({ policy: PACKAGE_POLICY.optional() });

/**
 * Every package's policy in the checkout at `repository`: each of `roots` whose
 * package.json has a `policy`. A package without one may use nothing.
 */
export const readPolicy = async (
  repository: string,
  roots: readonly string[],
): Promise<Policy> =>
  Object.fromEntries(
    (
      await Promise.all(
        roots.map(async (root) => {
          let text: string;
          try {
            text = await readFile(join(repository, root, POLICY_FILE), "utf8");
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
              return [];
            }
            throw error;
          }
          const { policy } = MANIFEST.parse(JSON.parse(text));
          return policy === undefined ? [] : [[root, policy] as const];
        }),
      )
    ).flat(),
  );

/**
 * Every package's policy at `commit`, in the repository git runs in: each of
 * `roots` whose package.json there has a policy that parses. A package
 * without one may use nothing; one whose policy does not parse is held by the
 * gate's policy rule.
 */
export const readPolicyAt = async (
  commit: string,
  roots: readonly string[],
): Promise<Policy> => {
  const files = new Set(
    (await runCommand(["git", "ls-tree", "-r", "-z", "--name-only", commit]))
      .split("\0")
      .filter((path) => path.endsWith(POLICY_FILE)),
  );
  const policies = await Promise.all(
    roots
      .filter((root) => files.has(manifestOf(root)))
      .map(async (root): Promise<[string, PackagePolicy][]> => {
        const text = await runCommand([
          "git",
          "show",
          `${commit}:${manifestOf(root)}`,
        ]);
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          return [];
        }
        const parsed = MANIFEST.safeParse(json);
        return parsed.success && parsed.data.policy !== undefined
          ? [[root, parsed.data.policy]]
          : [];
      }),
  );
  return Object.fromEntries(policies.flat());
};
