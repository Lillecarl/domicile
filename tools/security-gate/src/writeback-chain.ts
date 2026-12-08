/**
 * The commits whose signed approval covers a pull request's head.
 *
 * Write back (.github/workflows/writeback.yml) pushes one commit on top of the
 * commit a pull request's run ran, such as the engine repin after a build, and
 * stamps it with a `domicile-writeback` status from the gate's app. A person
 * who approved the run's commit approved the code that made the write-back, so
 * the approval carries over to it when the write-back itself needs none: one
 * parent, and no finding between that parent and it. The same holds again for
 * a write-back on top of a write-back.
 *
 * Anything else, including a commit someone else pushed on top, ends the run:
 * the head then needs its own approval.
 */
export const coveringCommits = async (
  head: string,
  stamped: ReadonlySet<string>,
  read: {
    /** The commit's parents. */
    readonly parentsOf: (commit: string) => Promise<readonly string[]>;
    /** How many findings the change from `from` to `to` has. */
    readonly findingsBetween: (from: string, to: string) => Promise<number>;
  },
): Promise<string[]> => {
  const covering = [head];
  let commit = head;
  while (stamped.has(commit)) {
    const parents = await read.parentsOf(commit);
    const [parent] = parents;
    if (
      parents.length !== 1 ||
      parent === undefined ||
      covering.includes(parent) ||
      (await read.findingsBetween(parent, commit)) > 0
    ) {
      break;
    }
    covering.push(parent);
    commit = parent;
  }
  return covering;
};
