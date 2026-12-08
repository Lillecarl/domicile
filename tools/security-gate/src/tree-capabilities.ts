/**
 * Checks every package's policy, the `policy` key of its package.json, against
 * the checkout this runs in: every package has one, which lists exactly what
 * its code uses (each environment variable, program, eval and computed global,
 * and the network), each with why, and the network addresses it names, each
 * with a kind and a reason; no address whose host is built at run time may be
 * `fetched`.
 * Each file it pins exists, has the pinned sha256 and says why.
 * With `--write`, rewrites them instead, keeping what was written by hand; a
 * new entry's why, or address's kind, is empty, to fill in.
 *
 *   bun tools/security-gate/src/tree-capabilities.ts --write
 */
import { lstat, readFile, readlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { anyHost, READ } from "./endpoints";
import { HOST_EXPOSERS } from "./host-exposers";
import type { PackagePolicy } from "./policy";
import { policyMap } from "./policy";
import { POLICY_FILE, readPolicy } from "./policy-file";
import { runCommand } from "./run-command";
import { sortedKeys } from "./sorted-keys";
import { treeLines, treeUses } from "./tree-lines";
import { COMPUTED } from "./use";
import { LISTS } from "./use-findings";

/** What git hashes for a pinned file: its bytes, or a symlink's target. */
async function pinnedContents(file: string): Promise<Uint8Array | undefined> {
  try {
    return (await lstat(file)).isSymbolicLink()
      ? new TextEncoder().encode(await readlink(file))
      : new Uint8Array(await readFile(file));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

const CODE =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|rs|cc|cpp|h|mm|gni)$|(?:^|\/)BUILD\.gn$/u;

const repository = (
  await runCommand(["git", "rev-parse", "--show-toplevel"])
).trim();
const { lines, roots } = await treeLines(
  new RegExp(`${CODE.source}|${READ.source}`, "u"),
);
const listed = await readPolicy(repository, roots);
const wanted = policyMap(lines, await treeUses(), roots, listed);
// A package.json with `policy` set to `policy`, its keys in biome's order.
const withPolicy = (manifest: string, policy: PackagePolicy): string => {
  const keys: Record<string, unknown> = {
    ...JSON.parse(manifest),
    policy,
  };
  return `${JSON.stringify(
    Object.fromEntries(
      Object.keys(keys)
        .sort()
        .map((key) => [key, keys[key]]),
    ),
    undefined,
    2,
  )}\n`;
};

if (process.argv.includes("--write")) {
  for (const root of roots) {
    const file = join(repository, root, POLICY_FILE);
    // Every package has a policy, even one that may use nothing.
    await writeFile(
      file,
      withPolicy(await readFile(file, "utf8"), wanted[root] ?? {}),
    );
  }
  process.stdout.write(
    `wrote the policy in ${roots.length} packages' ${POLICY_FILE}; run biome check --write on them\n`,
  );
} else {
  const problems: string[] = [];
  for (const root of [
    ...new Set([...Object.keys(wanted), ...Object.keys(listed)]),
  ].sort()) {
    if (listed[root] === undefined) {
      problems.push(
        `${root}/${POLICY_FILE} has no policy: every package has one, even if it is {}`,
      );
    }
    const want = JSON.stringify(sortedKeys(wanted[root] ?? {}));
    const have = JSON.stringify(sortedKeys(listed[root] ?? {}));
    if (want !== have) {
      problems.push(
        `the policy in ${root}/${POLICY_FILE} differs from the code:\n  code: ${want}\n  file: ${have}`,
      );
    }
    for (const key of LISTS) {
      for (const [entry, { why }] of Object.entries(
        listed[root]?.[key] ?? {},
      )) {
        if (why.trim() === "") {
          problems.push(
            `${key} ${entry} in ${root}: say why the package needs it${entry === COMPUTED ? ", and what names it can be" : ""}`,
          );
        }
      }
    }
    for (const [entry, { files }] of Object.entries(
      listed[root]?.exposesHost ?? {},
    )) {
      for (const path of Object.keys(files)) {
        if (!HOST_EXPOSERS.has(`${root}/${path}`)) {
          problems.push(
            `exposesHost ${entry} in ${root}: ${path} may not hand host power on; only the Electron host's host-hand-offs.ts and the sandbox's host-globals.ts may`,
          );
        }
      }
    }
    if (listed[root]?.network?.why.trim() === "") {
      problems.push(`network in ${root}: say what the package uses it for`);
    }
    for (const [path, { sha256, why }] of Object.entries(
      listed[root]?.files ?? {},
    )) {
      const file = join(repository, root, path);
      const contents = await pinnedContents(file);
      if (contents === undefined) {
        problems.push(`${path} in ${root}'s files: there is no such file`);
      } else if (
        new Bun.CryptoHasher("sha256").update(contents).digest("hex") !== sha256
      ) {
        problems.push(
          `${path} in ${root}'s files: its sha256 is not the file's; pin the file as it is, and say why it has to be that way`,
        );
      }
      if (why.trim() === "") {
        problems.push(
          `${path} in ${root}'s files: say why it has to be unreadable`,
        );
      }
    }
    for (const [endpoint, { kind, why }] of Object.entries(
      listed[root]?.endpoints ?? {},
    )) {
      if (kind === "" || why.trim() === "") {
        problems.push(
          `${endpoint} in ${root}: give it a kind (fetched, opened, not-fetched or build-only) and say why it is reached and what it carries`,
        );
      }
      // The run-time choke point allows `fetched` addresses, so one has to
      // name its host: one built at run time would let the desktop reach
      // anywhere.
      if (kind === "fetched" && anyHost(endpoint)) {
        problems.push(
          `${endpoint} in ${root}: a fetched address must name its host, and this one builds it at run time`,
        );
      }
    }
  }
  if (problems.length > 0) {
    process.stdout.write(
      `FAIL:\n${problems.map((problem) => `- ${problem}`).join("\n")}\nRegenerate: bun tools/security-gate/src/tree-capabilities.ts --write\n`,
    );
    process.exit(1);
  }
  process.stdout.write(
    `ok: ${Object.keys(listed).length} packages' policies match and explain their code\n`,
  );
}
