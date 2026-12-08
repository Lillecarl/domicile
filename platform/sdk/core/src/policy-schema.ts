// The `policy` key of a package's package.json: what the package's code may
// use, which the security gate checks before merge and the runtime loader will
// enforce, and the layout facts tools/testing/architecture checks. See
// docs/PACKAGE-POLICY.md.
//
// The schema is built from the caller's zod. The security gate passes its
// own, so this file imports nothing at run time and nothing outside it can
// change what the gate parses.

import type { z as Zod } from "zod";

/** What a desktop does with an endpoint. */
export const KINDS = [
  "fetched",
  "opened",
  "not-fetched",
  "build-only",
] as const;

/** The policy schema, built with `z`. */
export const policySchema = (z: typeof Zod) => {
  /** How many uses of an entry each file has. */
  const FILES = z.record(z.string(), z.number().int().positive());

  /** One entry of a list, or the network: why, and each file using it. */
  const ENTRY = z.strictObject({ files: FILES, why: z.string() });

  /**
   * One of the lists of what a package's code uses (`env`, `programs`,
   * `globals`, and the code lists `eval`, `exposesHost`, `loadsCode`, `native`,
   * `patchesShared` and `reflection`; see docs/PACKAGE-POLICY.md): each entry
   * with why and each file using it. A name built at run time is `{}`.
   */
  const LIST = z.record(z.string(), ENTRY).optional();

  /** Why a dependency may use something. */
  const WHY = z.strictObject({ why: z.string() });

  /** A list of names a dependency may use, each with why. */
  const NAMES = z.record(z.string(), WHY).optional();

  /**
   * What one of the package's dependencies may use at run time, written by
   * hand: no review reads a dependency's code, so the runtime sandbox gives
   * it only these. A name built at run time is `{}`.
   */
  const DEPENDENCY = z.strictObject({
    env: NAMES,
    eval: WHY.optional(),
    network: WHY.optional(),
    programs: NAMES,
  });

  /** One package's policy. */
  const PACKAGE_POLICY = z.strictObject({
    // tools/testing/architecture's: written by hand, kept as they are here.
    clusterReason: z.string().optional(),
    // What the dependencies its processes load may use, by package name.
    dependencies: z.record(z.string(), DEPENDENCY).optional(),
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
    exposesHost: LIST,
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
    loadsCode: LIST,
    native: LIST,
    // Why the package uses the network, and each file using it; where to is
    // `endpoints`.
    network: ENTRY.optional(),
    patchesShared: LIST,
    programs: LIST,
    reflection: LIST,
    typeClusterReasons: z.record(z.string(), z.string()).optional(),
  });
  return PACKAGE_POLICY;
};

/** One package's policy, parsed. */
export type PackagePolicy = Zod.infer<ReturnType<typeof policySchema>>;

/** What a package's code may use: its policy without the layout keys. */
export type Grants = Pick<
  PackagePolicy,
  | "dependencies"
  | "endpoints"
  | "env"
  | "eval"
  | "exposesHost"
  | "files"
  | "globals"
  | "loadsCode"
  | "native"
  | "network"
  | "patchesShared"
  | "programs"
  | "reflection"
>;

/** `policy`'s grants: what its package's code may use. */
export const grantsOf = ({
  clusterReason: _clusterReason,
  layer: _layer,
  layerExceptions: _layerExceptions,
  typeClusterReasons: _typeClusterReasons,
  ...grants
}: PackagePolicy): Grants => grants;
