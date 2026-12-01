/**
 * What a signed approval covers, so it outlasts changes it doesn't need to see:
 * a fingerprint of the findings that need it. Each finding counts by its rule,
 * its path and exactly what it judged: its `subject`, or else the file's
 * contents at the merge base and at the head. Merging the base branch in,
 * fixing a conflict elsewhere or changing code only the pass-or-fail checks
 * read keeps it; any change to what a finding judged, on either side, ends it.
 */
import type { Finding } from "./finding";
import { runCommand } from "./run-command";

/** The fingerprint of `findings`, found in the change from `from` to `to`. */
export const heldFingerprint = async (
  findings: readonly Finding[],
  from: string,
  to: string,
): Promise<string> => {
  const base = (await runCommand(["git", "merge-base", from, to])).trim();
  const entries = await Promise.all(
    findings.map(async ({ path, rule, subject }) => [
      rule,
      path,
      subject ??
        `${await contentsHash(base, path)} ${await contentsHash(to, path)}`,
    ]),
  );
  // Each finding once, in one order, whatever order the rules ran in.
  const canonical = [
    ...new Set(entries.map((entry) => JSON.stringify(entry))),
  ].sort();
  return new Bun.CryptoHasher("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");
};

/** The sha256 of `path` at `commit`, or `-` where it is not there. */
const contentsHash = async (commit: string, path: string): Promise<string> => {
  const child = Bun.spawn(["git", "cat-file", "blob", `${commit}:${path}`], {
    stderr: "ignore",
    stdout: "pipe",
  });
  const [bytes, code] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    child.exited,
  ]);
  return code === 0
    ? new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
    : "-";
};
