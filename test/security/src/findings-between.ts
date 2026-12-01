/**
 * Every finding in a change between two commits of the repository git is
 * run in, checked against the policy in another checkout. `main` runs it for
 * the gate's verdict, and `findings` for `approve`, which shows what the gate
 * finds before you sign.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";
import { addedLines, binaryFiles } from "./added-lines";
import { capabilityFindings } from "./capability-findings";
import { changedContents } from "./changed-contents";
import { changedFiles } from "./changed-files";
import { endpointFindings } from "./endpoints";
import { engineFootprintFindings } from "./engine-footprint";
import { fileModes } from "./file-modes";
import type { Finding } from "./finding";
import { hiddenTextFindings } from "./hidden-text";
import { capabilitiesIn, endpointsIn } from "./policy";
import { readPolicy } from "./policy-file";
import { verifyFor } from "./rules";
import { runCommand } from "./run-command";
import {
  isPolicyFile,
  policyFindings,
  sensitivePathFindings,
} from "./sensitive-paths";
import { SUPPLY_CHAIN_FILES, supplyChainFindings } from "./supply-chain";
import { unreadableCodeFindings } from "./unreadable-code";

const footprint = z.object({ directories: z.array(z.string()) });

/**
 * The checkout whose policy and engine footprint a change is held to: the
 * gate's own, never the change's.
 */
export type Trusted = {
  /** The root of a checkout of main. */
  readonly checkout: string;
};

/** The checkout this file is in, which is the gate's. */
export const OWN_CHECKOUT: Trusted = {
  checkout: join(import.meta.dir, "..", "..", ".."),
};

/** Every finding in the change from commit `from` to commit `to`. */
export const findingsBetween = async (
  from: string,
  to: string,
  trusted: Trusted,
): Promise<Finding[]> => {
  const files = await changedFiles(from, to);
  const added = await addedLines(from, to);
  const roots = await packageRoots([from, to]);
  const policy = await readPolicy(trusted.checkout, roots);
  return [
    ...sensitivePathFindings(files),
    ...policyFindings(
      await changedContents(
        from,
        to,
        files.flatMap((file) => {
          if (isPolicyFile(file.path)) {
            return [file];
          }
          // A policy file renamed away is checked at its old path, as removed.
          return file.oldPath !== undefined && isPolicyFile(file.oldPath)
            ? [{ path: file.oldPath }]
            : [];
        }),
      ),
    ),
    ...hiddenTextFindings({ added, modes: await fileModes(from, to) }),
    ...unreadableCodeFindings({
      added,
      binaries: await binaryFiles(from, to),
    }),
    ...supplyChainFindings(
      await changedContents(
        from,
        to,
        files.filter((file) => SUPPLY_CHAIN_FILES.match(file.path)),
      ),
    ),
    ...capabilityFindings(added, roots, capabilitiesIn(policy)),
    ...endpointFindings(added, roots, endpointsIn(policy)),
    ...engineFootprintFindings(
      await changedContents(
        from,
        to,
        files.filter((file) => file.path.endsWith(".patch")),
      ),
      footprint.parse(
        JSON.parse(
          await readFile(
            join(trusted.checkout, "test", "security", "engine-footprint.json"),
            "utf8",
          ),
        ),
      ).directories,
    ),
  ];
};

/**
 * What `approve` shows of the findings at `head`: each with what an approver
 * checks for it.
 */
export const reportOf = (head: string, findings: readonly Finding[]) => ({
  findings: findings.map((finding) => ({
    ...finding,
    verify: verifyFor(finding.rule),
  })),
  head,
});

/**
 * The directories holding a package.json or Cargo.toml in any of `commits`.
 * Both sides count, so neither adding nor removing a manifest moves code into
 * a package with more capabilities: a new package starts with none.
 */
const packageRoots = async (commits: readonly string[]): Promise<string[]> => {
  const lists = await Promise.all(
    commits.map((commit) =>
      runCommand(["git", "ls-tree", "-r", "-z", "--name-only", commit]),
    ),
  );
  return [
    ...new Set(
      lists
        .flatMap((list) => list.split("\0"))
        .filter((file) => /(?:^|\/)(?:package\.json|Cargo\.toml)$/u.test(file))
        .filter((file) => file.includes("/"))
        .map((file) => file.slice(0, file.lastIndexOf("/"))),
    ),
  ];
};
