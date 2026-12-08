import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { PACKAGE_POLICY } from "./package-policy";

import type { PackagePolicy, Policy } from "./policy";
import { runCommand } from "./run-command";

/**
 * Each package's policy is the `policy` key of the manifest of this name at the
 * package's root: its layer and clusters, which tools/testing/architecture checks, and
 * what its code uses and every network address it names, which the gate
 * checks and the engine will read at run time.
 * See docs/PACKAGE-POLICY.md.
 */
export const POLICY_FILE = "package.json";

/** The path of the package.json holding the policy of the package at `root`. */
export const manifestOf = (root: string): string =>
  root === "." ? POLICY_FILE : `${root}/${POLICY_FILE}`;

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
