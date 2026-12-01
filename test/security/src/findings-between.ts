/**
 * Every finding in a change between two commits of the repository git is
 * run in. Code is checked against the policy at the change's head, so a change
 * that adds a call and the policy entry allowing it is held only for the
 * policy, which is what a person signs. `main` runs it for the gate's verdict,
 * and `findings` for `approve`, which shows what the gate finds before you
 * sign.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";
import { addedLines, binaryFiles } from "./added-lines";
import { inPackage, packageOf } from "./capabilities";
import { capabilityFindings } from "./capability-findings";
import { changedContents } from "./changed-contents";
import { changedFiles } from "./changed-files";
import { endpointFindings } from "./endpoints";
import { engineFootprintFindings } from "./engine-footprint";
import { fileModes } from "./file-modes";
import type { Finding, Findings } from "./finding";
import { hiddenTextFindings } from "./hidden-text";
import type { Policy } from "./policy";
import { capabilitiesIn, endpointsIn } from "./policy";
import { readPolicyAt } from "./policy-file";
import { fixFor, verifyFor } from "./rules";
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
 * The checkout whose engine footprint a change is held to: the gate's own,
 * never the change's.
 */
export type Trusted = {
  /** The root of a checkout of main. */
  readonly checkout: string;
};

/** The checkout this file is in, which is the gate's. */
export const OWN_CHECKOUT: Trusted = {
  checkout: join(import.meta.dir, "..", "..", ".."),
};

/**
 * The content rules a package's policy may allow for one file, by pinning its
 * contents in `files`: what a check cannot read, but a person can vouch for.
 */
const PINNABLE = new Set([
  "binary-file",
  "encoded-blob",
  "encoded-text",
  "minified",
  "symlink",
]);

/**
 * Content rules still held for a signature rather than refused, until the
 * package policy lists each such call.
 */
const HELD_CONTENT = new Set(["dynamic-code"]);

/** Every finding in the change from commit `from` to commit `to`. */
export const findingsBetween = async (
  from: string,
  to: string,
  trusted: Trusted,
): Promise<Findings> => {
  const files = await changedFiles(from, to);
  const added = await addedLines(from, to);
  const roots = await packageRoots([from, to]);
  const policy = await readPolicyAt(to, roots);
  const content = [
    ...hiddenTextFindings({ added, modes: await fileModes(from, to) }),
    ...unreadableCodeFindings({
      added,
      binaries: await binaryFiles(from, to),
    }),
  ];
  const pinned = await pinnedFiles(to, roots, policy, content);
  return {
    held: [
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
      ...content.filter(({ rule }) => HELD_CONTENT.has(rule)),
      ...supplyChainFindings(
        await changedContents(
          from,
          to,
          files.filter((file) => SUPPLY_CHAIN_FILES.match(file.path)),
        ),
      ),
      ...engineFootprintFindings(
        await changedContents(
          from,
          to,
          files.filter((file) => file.path.endsWith(".patch")),
        ),
        footprint.parse(
          JSON.parse(
            await readFile(
              join(
                trusted.checkout,
                "test",
                "security",
                "engine-footprint.json",
              ),
              "utf8",
            ),
          ),
        ).directories,
      ),
    ],
    refused: [
      ...content.filter(
        ({ path, rule }) =>
          !HELD_CONTENT.has(rule) && !(PINNABLE.has(rule) && pinned.has(path)),
      ),
      ...capabilityFindings(added, roots, capabilitiesIn(policy)),
      ...endpointFindings(added, roots, endpointsIn(policy)),
    ],
  };
};

/**
 * The paths among `findings` that their package's policy at `commit` pins, in
 * `files`, to exactly the contents they have there.
 */
const pinnedFiles = async (
  commit: string,
  roots: readonly string[],
  policy: Policy,
  findings: readonly Finding[],
): Promise<Set<string>> => {
  const paths = [
    ...new Set(
      findings.filter(({ rule }) => PINNABLE.has(rule)).map(({ path }) => path),
    ),
  ];
  const pinned = await Promise.all(
    paths.map(async (path) => {
      const root = packageOf(path, roots);
      const pin = policy[root]?.files?.[inPackage(path, root)];
      return pin !== undefined && pin.sha256 === (await sha256At(commit, path))
        ? [path]
        : [];
    }),
  );
  return new Set(pinned.flat());
};

/** The sha256 of the contents of `path` at `commit`, or of a symlink's target. */
export const sha256At = async (
  commit: string,
  path: string,
): Promise<string> => {
  const child = Bun.spawn(["git", "cat-file", "blob", `${commit}:${path}`], {
    stderr: "pipe",
    stdout: "pipe",
  });
  const [bytes, stderr, code] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) {
    throw new Error(`git cat-file ${commit}:${path} exited ${code}: ${stderr}`);
  }
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
};

/**
 * What `approve` shows of the findings at `head`: each held one with what an
 * approver checks for it, and each refused one with how to fix it.
 */
export const reportOf = (head: string, { held, refused }: Findings) => ({
  head,
  held: held.map((finding) => ({
    ...finding,
    verify: verifyFor(finding.rule),
  })),
  refused: refused.map((finding) => ({
    ...finding,
    fix: fixFor(finding.rule),
  })),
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
