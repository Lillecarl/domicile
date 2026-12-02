/**
 * The capability half of each package's package.json policy: for each
 * package, the capabilities its shipped code uses (./capabilities) and the
 * network addresses it names (./endpoints). Both halves are generated from the
 * tree; why each capability is needed, and an endpoint's `kind` and `why`, are
 * written by hand.
 */
import type { AddedLine } from "./added-line";
import type { Capability } from "./capabilities";
import type { CapabilityMap } from "./capability-findings";
import { capabilityMap } from "./capability-findings";
import type { Endpoint, EndpointMap } from "./endpoints";
import { endpointMap } from "./endpoints";

/**
 * One package's policy. The capability half is left out when it
 * is empty; test/architecture's keys are carried through untouched.
 */
export type PackagePolicy = {
  readonly clusterReason?: string | undefined;
  readonly layer?: string | undefined;
  readonly layerExceptions?: Readonly<Record<string, string>> | undefined;
  readonly typeClusterReasons?: Readonly<Record<string, string>> | undefined;
  readonly capabilities?:
    | Readonly<Partial<Record<Capability, string>>>
    | undefined;
  readonly endpoints?: Readonly<Record<string, Endpoint>> | undefined;
  readonly files?: Readonly<Record<string, PinnedFile>> | undefined;
  // What its code uses, by name (./uses): read and shown by approve, not yet
  // enforced.
  readonly env?: Readonly<Record<string, ListEntry>> | undefined;
  readonly programs?: Readonly<Record<string, ListEntry>> | undefined;
  readonly eval?: Readonly<Record<string, ListEntry>> | undefined;
  readonly globals?: Readonly<Record<string, ListEntry>> | undefined;
  /**
   * Why the package uses the network, as a sentence or, in the format
   * replacing it, an entry counting each file's uses; where to is `endpoints`.
   */
  readonly network?: string | ListEntry | undefined;
};

/**
 * One entry of a list, or the network: why the package needs it and how many
 * uses each file of the package has, by its path from the package's root. The
 * counts are optional until every policy has them.
 */
export type ListEntry = {
  readonly why: string;
  readonly files?: Readonly<Record<string, number>> | undefined;
};

/** A file the gate reads only by its hash, with why it has to be that way. */
export type PinnedFile = {
  readonly sha256: string;
  readonly why: string;
};

/** Every package's policy, by package root. */
export type Policy = Readonly<Record<string, PackagePolicy>>;

/** Each package's capabilities in `policy`. */
export const capabilitiesIn = (policy: Policy): CapabilityMap =>
  Object.fromEntries(
    Object.entries(policy).flatMap(([root, { capabilities }]) =>
      capabilities === undefined
        ? []
        : [[root, Object.keys(capabilities) as Capability[]]],
    ),
  );

/** Each package's endpoints in `policy`. */
export const endpointsIn = (policy: Policy): EndpointMap =>
  Object.fromEntries(
    Object.entries(policy).flatMap(([root, { endpoints }]) =>
      endpoints === undefined ? [] : [[root, endpoints]],
    ),
  );

/**
 * The policy `lines` (every line of the tree) call for: `listed`'s, with its
 * capabilities and endpoints regenerated, keeping each capability's `why` and
 * each endpoint's `kind` and `why`. A package left with nothing is left out.
 */
export const policyMap = (
  lines: readonly AddedLine[],
  roots: readonly string[],
  listed: Policy = {},
): Record<string, PackagePolicy> => {
  const capabilities = capabilityMap(lines, roots);
  const endpoints = endpointMap(lines, roots, endpointsIn(listed));
  return Object.fromEntries(
    [
      ...new Set([
        ...Object.keys(listed),
        ...Object.keys(capabilities),
        ...Object.keys(endpoints),
      ]),
    ]
      .sort()
      .flatMap((root) => {
        const {
          capabilities: _capabilities,
          endpoints: _endpoints,
          ...kept
        } = listed[root] ?? {};
        const policy: PackagePolicy = {
          ...kept,
          ...(capabilities[root] === undefined
            ? {}
            : {
                capabilities: Object.fromEntries(
                  capabilities[root].map((capability) => [
                    capability,
                    listed[root]?.capabilities?.[capability] ?? "",
                  ]),
                ),
              }),
          ...(endpoints[root] === undefined
            ? {}
            : { endpoints: endpoints[root] }),
        };
        return Object.keys(policy).length === 0 ? [] : [[root, policy]];
      }),
  );
};
