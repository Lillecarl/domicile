/**
 * The commit the gate judges a pull request at: its head merged onto the tip
 * of main, which is what merging it lands. A branch made before main dropped or
 * narrowed a policy entry still carries the older entry, and judged at its own
 * head, code it adds would be checked against that and pass unsigned. Merged,
 * its code is checked against main's policy as it is now. A head that has
 * main's tip already is judged as it is.
 */

/**
 * `head` merged onto `base`, as a commit of the repository git is run in, or
 * `undefined` when they don't merge cleanly. Only its contents count: what
 * the gate finds and what an approval signs never name the commit itself.
 */
export const mergedOnto = async (
  base: string,
  head: string,
  repo = ".",
): Promise<string | undefined> => {
  const git = (args: readonly string[], codes?: readonly number[]) =>
    gitIn(repo, args, codes);
  const tip = (await git(["rev-parse", "--verify", `${base}^{commit}`])).stdout;
  if ((await git(["merge-base", tip, head])).stdout === tip) {
    return head;
  }
  const merge = await git(
    ["merge-tree", "--write-tree", "--no-messages", tip, head],
    // 1 is a conflict; anything else failed.
    [0, 1],
  );
  if (merge.code === 1) {
    return undefined;
  }
  return (
    await git([
      // An identity of its own: the gate's checkout has none configured.
      "-c",
      "user.name=domicile-gate",
      "-c",
      "user.email=gate",
      "commit-tree",
      merge.stdout,
      "-p",
      tip,
      "-p",
      head,
      "-m",
      "gate merge",
    ])
  ).stdout;
};

/** Runs git in `repo`; throws unless it exits with one of `codes`. */
const gitIn = async (
  repo: string,
  args: readonly string[],
  codes: readonly number[] = [0],
): Promise<{ code: number; stdout: string }> => {
  const child = Bun.spawn(["git", ...args], {
    cwd: repo,
    stderr: "pipe",
    stdin: "ignore",
    stdout: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (codes.includes(code)) {
    // The first line: merge-tree lists conflicted files after the tree.
    return { code, stdout: stdout.split("\n")[0] ?? "" };
  } else {
    throw new Error(`git ${args.join(" ")} exited ${code}: ${stderr}`);
  }
};
