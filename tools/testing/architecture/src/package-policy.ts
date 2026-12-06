// The keys of each package's policy, the `policy` key of its package.json, that
// these checks read: its
// layer, the uses its layer refuses that it is allowed anyway, and why it is
// one package (or one type) though its parts share nothing. The file also holds
// what its code uses and the addresses it names, which tools/security-gate checks. See
// docs/PACKAGE-POLICY.md.

import { readFileSync } from "node:fs";
import path from "node:path";

/** What these checks read of one package's policy. */
export type PackagePolicy = {
  readonly layer?: string;
  /** Each package this one may use though its layer may not, and why. */
  readonly layerExceptions?: Readonly<Record<string, string>>;
  /** Why the package is one package though its exports share nothing. */
  readonly clusterReason?: string;
  /** Each struct of the crate whose fields no method joins, and why it is one type anyway. */
  readonly typeClusterReasons?: Readonly<Record<string, string>>;
};

/** The policy of the package at `directory` under `root`, or an empty one. */
export const readPackagePolicy = (
  root: string,
  directory: string,
): PackagePolicy => {
  try {
    return (
      (
        JSON.parse(
          readFileSync(path.join(root, directory, "package.json"), "utf8"),
        ) as { policy?: PackagePolicy }
      ).policy ?? {}
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {};
    }
    throw error;
  }
};
