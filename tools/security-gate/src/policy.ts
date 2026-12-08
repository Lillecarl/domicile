/**
 * The generated half of each package's package.json policy: what its code
 * uses (./uses) and the network addresses it names (./endpoints), both read
 * from the tree. Each entry's why, and an endpoint's `kind`, are written by
 * hand.
 */
import type { AddedLine } from "./added-line";
import type { Endpoint, EndpointMap } from "./endpoints";
import { endpointMap } from "./endpoints";
import { useMap } from "./use-findings";
import type { PlacedUse } from "./uses";

/**
 * One package's policy. A generated key is left out when it is empty;
 * tools/testing/architecture's keys are carried through untouched.
 */
export type PackagePolicy = {
  readonly clusterReason?: string | undefined;
  readonly layer?: string | undefined;
  readonly layerExceptions?: Readonly<Record<string, string>> | undefined;
  readonly typeClusterReasons?: Readonly<Record<string, string>> | undefined;
  // What its dependencies may use at run time, written by hand.
  readonly dependencies?:
    | Readonly<Record<string, DependencyGrants>>
    | undefined;
  readonly endpoints?: Readonly<Record<string, Endpoint>> | undefined;
  readonly files?: Readonly<Record<string, PinnedFile>> | undefined;
  // What its code uses, by name (./uses).
  readonly env?: Readonly<Record<string, ListEntry>> | undefined;
  readonly programs?: Readonly<Record<string, ListEntry>> | undefined;
  readonly eval?: Readonly<Record<string, ListEntry>> | undefined;
  readonly exposesHost?: Readonly<Record<string, ListEntry>> | undefined;
  readonly globals?: Readonly<Record<string, ListEntry>> | undefined;
  readonly loadsCode?: Readonly<Record<string, ListEntry>> | undefined;
  readonly native?: Readonly<Record<string, ListEntry>> | undefined;
  readonly patchesShared?: Readonly<Record<string, ListEntry>> | undefined;
  readonly reflection?: Readonly<Record<string, ListEntry>> | undefined;
  /**
   * Why the package uses the network, and how many uses each file has; where
   * to is `endpoints`.
   */
  readonly network?: ListEntry | undefined;
};

/**
 * One entry of a list, or the network: why the package needs it, and how many
 * uses each file of the package has, by its path from the package's root. A
 * use in a file it doesn't count, or one more than it counts, is new.
 */
export type ListEntry = {
  readonly why: string;
  readonly files: Readonly<Record<string, number>>;
};

/** What one dependency may use at run time: each with why. */
export type DependencyGrants = {
  readonly env?: Readonly<Record<string, { readonly why: string }>> | undefined;
  readonly eval?: { readonly why: string } | undefined;
  readonly network?: { readonly why: string } | undefined;
  readonly programs?:
    | Readonly<Record<string, { readonly why: string }>>
    | undefined;
};

/** A file the gate reads only by its hash, with why it has to be that way. */
export type PinnedFile = {
  readonly sha256: string;
  readonly why: string;
};

/** Every package's policy, by package root. */
export type Policy = Readonly<Record<string, PackagePolicy>>;

/** Each package's endpoints in `policy`. */
export const endpointsIn = (policy: Policy): EndpointMap =>
  Object.fromEntries(
    Object.entries(policy).flatMap(([root, { endpoints }]) =>
      endpoints === undefined ? [] : [[root, endpoints]],
    ),
  );

/**
 * The policy the tree calls for, from `lines` (every line of it, for its
 * addresses) and `uses` (every use in it): `listed`'s, with its lists, network
 * and endpoints regenerated, keeping each entry's `why` and each endpoint's
 * `kind` and `why`. A package left with nothing is left out.
 */
export const policyMap = (
  lines: readonly AddedLine[],
  uses: readonly PlacedUse[],
  roots: readonly string[],
  listed: Policy = {},
): Record<string, PackagePolicy> => {
  const used = useMap(uses, roots, listed);
  const endpoints = endpointMap(lines, roots, endpointsIn(listed));
  return Object.fromEntries(
    [
      ...new Set([
        ...Object.keys(listed),
        ...Object.keys(used),
        ...Object.keys(endpoints),
      ]),
    ]
      .sort()
      .flatMap((root) => {
        const {
          endpoints: _endpoints,
          env: _env,
          eval: _eval,
          exposesHost: _exposesHost,
          globals: _globals,
          loadsCode: _loadsCode,
          native: _native,
          network: _network,
          patchesShared: _patchesShared,
          programs: _programs,
          reflection: _reflection,
          ...kept
        } = listed[root] ?? {};
        const policy: PackagePolicy = {
          ...kept,
          ...used[root],
          ...(endpoints[root] === undefined
            ? {}
            : { endpoints: endpoints[root] }),
        };
        return Object.keys(policy).length === 0 ? [] : [[root, policy]];
      }),
  );
};
