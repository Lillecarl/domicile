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
import { changedContents } from "./changed-contents";
import { changedFiles } from "./changed-files";
import { endpointFindings } from "./endpoints";
import { engineFootprintFindings } from "./engine-footprint";
import { enginePinFindings, PIN, VERSION } from "./engine-pin";
import { fileModes } from "./file-modes";
import { fileWriteFindings, mayWriteFiles } from "./file-writes";
import type { Finding, Findings } from "./finding";
import { generatedFindings } from "./generated";
import { hiddenTextFindings } from "./hidden-text";
import { inPackage, packageOf } from "./package-of";
import { packageRoots, uncountedPackagesAt } from "./package-uses";
import {
  decodedSeries,
  gainsTests,
  patchCodeFindings,
  removesWrappers,
  SERIES,
  seriesLayoutFindings,
} from "./patch-code";
import type { Policy } from "./policy";
import { endpointsIn } from "./policy";
import { readPolicyAt } from "./policy-file";
import { fixFor } from "./rules";
import { runCommand } from "./run-command";
import {
  ENGINE_INTERFACES,
  engineLineFindings,
  exposureFindings,
  isPolicyFile,
  originsFindings,
  policyFindings,
  sensitivePathFindings,
  WORKSPACE_NIX,
  workspaceNixFindings,
} from "./sensitive-paths";
import {
  patchFileFindings,
  patchFilesOf,
  SUPPLY_CHAIN_FILES,
  supplyChainFindings,
} from "./supply-chain";
import { unreadableCodeFindings } from "./unreadable-code";
import { useFindings } from "./use-findings";
import { readsUses, usesInFile } from "./uses";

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
 * Content rules held for a signature rather than refused: code run from a
 * string in a file no reader parses, such as a shell script's `eval`, which no
 * policy can list.
 */
const HELD_CONTENT = new Set(["dynamic-code"]);

/**
 * Throws below the repository's root: git takes the paths the gate names as
 * relative to the folder it runs in, so it would find no files there and pass
 * a change unread.
 */
const requireRepositoryRoot = async (): Promise<void> => {
  const below = (
    await runCommand(["git", "rev-parse", "--show-prefix"])
  ).trim();
  if (below !== "") {
    throw new Error(
      `run the security gate from the repository's root, not from ${below}`,
    );
  }
};

/**
 * Every finding in the change from commit `from` to commit `to`, in the
 * repository whose root it is run from.
 */
export const findingsBetween = async (
  from: string,
  to: string,
  trusted: Trusted,
): Promise<Findings> => {
  await requireRepositoryRoot();
  const files = await changedFiles(from, to);
  const added = await addedLines(from, to);
  const roots = await packageRoots([from, to]);
  const uncounted = await uncountedPackagesAt(to);
  const policy = await readPolicyAt(to, roots);
  const content = [
    ...hiddenTextFindings({ added, modes: await fileModes(from, to) }),
    ...unreadableCodeFindings({
      added,
      binaries: await binaryFiles(from, to),
    }),
  ];
  const pinned = await pinnedFiles(to, roots, policy, content);
  const series = await decodedSeries(
    await changedContents(
      from,
      to,
      files.filter((file) => SERIES.match(file.path)),
    ),
  );
  // The rest of the series at `to`, read only when a changed patch removes
  // a line that could unwrap code another patch adds, or adds a test to a
  // list another patch may have made ship.
  const unchanged =
    removesWrappers(series) || gainsTests(series)
      ? await decodedSeries(
          (
            await changedContents(
              to,
              to,
              (
                await runCommand([
                  "git",
                  "ls-tree",
                  "-r",
                  "-z",
                  "--name-only",
                  to,
                  "--",
                  "platform/core/engine/patches/",
                ])
              )
                .split("\0")
                .filter(
                  (path) =>
                    SERIES.match(path) &&
                    !series.some((file) => file.path === path),
                )
                .map((path) => ({ path })),
            )
          ).map(({ after, path }) => ({
            path,
            ...(after === undefined ? {} : { after }),
          })),
        )
      : [];
  const patchCode = patchCodeFindings(series, unchanged);
  return {
    held: [
      ...sensitivePathFindings(files),
      ...workspaceNixFindings(
        await changedContents(
          from,
          to,
          files.filter(({ oldPath, path }) =>
            [oldPath, path].includes(WORKSPACE_NIX),
          ),
        ),
      ),
      ...engineLineFindings(added),
      ...fileWriteFindings(
        await changedContents(
          from,
          to,
          files.filter(({ path }) => mayWriteFiles(path)),
        ),
      ),
      ...exposureFindings(
        await changedContents(
          from,
          to,
          files.filter(({ path }) => ENGINE_INTERFACES.match(path)),
        ),
      ),
      ...policyFindings(
        await changedContents(
          from,
          to,
          files.flatMap((file) => {
            if (isPolicyFile(file.path)) {
              // One renamed from another name was no manifest before, so all
              // it says is new.
              return file.oldPath === undefined || isPolicyFile(file.oldPath)
                ? [file]
                : [{ path: file.path }];
            }
            // A policy file renamed away is checked at its old path, as removed.
            return file.oldPath !== undefined && isPolicyFile(file.oldPath)
              ? [{ path: file.oldPath }]
              : [];
          }),
        ),
      ),
      ...originsFindings(
        await changedContents(
          from,
          to,
          files
            .filter(({ path }) => isPolicyFile(path))
            .map(({ path }) => ({ path })),
        ),
      ),
      ...content.filter(({ rule }) => HELD_CONTENT.has(rule)),
      ...supplyChainFindings(
        await changedContents(
          from,
          to,
          files.flatMap(({ oldPath, path }) =>
            // A lockfile or manifest renamed away is checked at its old
            // path, as removed.
            [path, ...(oldPath === undefined ? [] : [oldPath])]
              .filter((at) => SUPPLY_CHAIN_FILES.match(at))
              .map((at) => ({ path: at })),
          ),
        ),
      ),
      // The patches `bun install` applies, as the root lockfile names them
      // before or after the change.
      ...patchFileFindings(
        files.flatMap(({ oldPath, path }) =>
          oldPath === undefined ? [path] : [path, oldPath],
        ),
        (await changedContents(from, to, [{ path: "bun.lock" }])).flatMap(
          ({ after, before }) => [
            ...patchFilesOf(after),
            ...patchFilesOf(before),
          ],
        ),
      ),
      ...seriesLayoutFindings(files),
      ...enginePinFindings(
        await changedContents(from, to, [{ path: PIN }, { path: VERSION }]),
      ),
      ...patchCode.filter(({ rule }) => rule !== "hidden-text"),
      ...engineFootprintFindings(
        series,
        footprint.parse(
          JSON.parse(
            await readFile(
              join(
                trusted.checkout,
                "tools",
                "security-gate",
                "engine-footprint.json",
              ),
              "utf8",
            ),
          ),
        ).directories,
      ),
    ],
    refused: [
      // Hidden text an encoded engine patch adds: as refused as written text.
      ...patchCode.filter(({ rule }) => rule === "hidden-text"),
      ...content.filter(
        ({ path, rule }) =>
          !HELD_CONTENT.has(rule) && !(PINNABLE.has(rule) && pinned.has(path)),
      ),
      ...useFindings(
        (
          await changedContents(
            from,
            to,
            files.filter(({ path }) => readsUses(path)),
          )
        ).flatMap(({ after, path }) =>
          after === undefined ? [] : usesInFile(path, after, uncounted),
        ),
        roots,
        policy,
      ),
      ...endpointFindings(added, roots, endpointsIn(policy)),
      ...(await generatedFindings(
        to,
        files.flatMap(({ oldPath, path }) =>
          oldPath === undefined ? [path] : [path, oldPath],
        ),
        trusted,
      )),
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
 * What `approve` shows of the findings at `head`: each refused one with how to
 * fix it.
 */
export const reportOf = (head: string, { held, refused }: Findings) => ({
  head,
  held,
  refused: refused.map((finding) => ({
    ...finding,
    fix: fixFor(finding.rule),
  })),
});
