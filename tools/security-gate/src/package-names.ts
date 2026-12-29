import { blobsAt } from "./blobs-at";
import { textsOf } from "./package-uses";
import { rootOfManifest } from "./policy-changes";
import { runCommand } from "./run-command";

/** What to call the package at each root, `.` for the repository's. */
export const packageNames = async (
  base: string,
  head: string,
  run: typeof runCommand = runCommand,
): Promise<Map<string, string>> =>
  labeled(await namesAt(base, run), await namesAt(head, run));

/**
 * Each root's name in `before`, where a pull request can't have picked it. One
 * only in `after`, or by a name another has too, has its root after its name.
 */
export const labeled = (
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): Map<string, string> => {
  const names = new Map([...after, ...before]);
  const roots = Map.groupBy(names, ([, name]) => name);
  return new Map(
    [...names]
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([root, name]) => [
        root,
        name === root || (before.has(root) && roots.get(name)?.length === 1)
          ? name
          : `${name} (${root})`,
      ]),
  );
};

/** Each package.json's name at `commit`, by its root. */
const namesAt = async (
  commit: string,
  run: typeof runCommand,
): Promise<Map<string, string>> => {
  const manifests = [...(await blobsAt(commit, run))].filter(([path]) =>
    /(?:^|\/)package\.json$/u.test(path),
  );
  const texts = await textsOf(
    [...new Set(manifests.map(([, blob]) => blob))],
    run,
  );
  return new Map(
    manifests.map(([path, blob]) => {
      const root = rootOfManifest(path);
      return [root, nameIn(texts.get(blob) ?? "") ?? root];
    }),
  );
};

/** The name a package.json's text gives, if it reads and has one. */
const nameIn = (text: string): string | undefined => {
  try {
    const name: unknown = JSON.parse(text)?.name;
    return typeof name === "string" && name !== "" ? name : undefined;
  } catch {
    return undefined;
  }
};
