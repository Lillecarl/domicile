/**
 * What each package's code uses at a commit (./uses), read from the commit's
 * objects without checking it out: what `approve` shows beside each policy
 * entry, so an approver reads every place a package uses what it lists.
 */
import {
  holdsUncounted,
  packageOf,
  uncountedCratesOf,
  uncountedPackagesOf,
} from "./package-of";
import { runCommand } from "./run-command";
import type { PlacedUse } from "./uses";
import { readsUses, usesInFile } from "./uses";

/** Every file tracked at `commit`. */
const filesAt = async (
  commit: string,
  run: typeof runCommand,
): Promise<string[]> =>
  (await run(["git", "ls-tree", "-r", "-z", "--name-only", commit]))
    .split("\0")
    .filter((file) => file !== "");

/** The directory holding `file`, or `.` for one at the repository's root. */
const rootOf = (file: string): string =>
  file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".";

/** The directories of `files` holding a package.json or Cargo.toml. */
export const rootsOf = (files: readonly string[]): string[] => [
  ...new Set(
    files
      .filter((file) => /(?:^|\/)(?:package\.json|Cargo\.toml)$/u.test(file))
      // The repository's own manifest makes `.` a package like any other.
      .map(rootOf),
  ),
];

/**
 * The directories holding a package.json or Cargo.toml in any of `commits`.
 * Both sides count, so neither adding nor removing a manifest moves code into
 * a package with more capabilities: a new package starts with none.
 */
export const packageRoots = async (
  commits: readonly string[],
  run: typeof runCommand = runCommand,
): Promise<string[]> =>
  rootsOf(
    (await Promise.all(commits.map((commit) => filesAt(commit, run)))).flat(),
  );

/**
 * The workspace packages at `commit` whose code counts for nothing, by name:
 * shipped code that imports one runs code no policy reads.
 */
export const uncountedPackagesAt = async (
  commit: string,
  run: typeof runCommand = runCommand,
): Promise<Set<string>> => {
  const files = await filesAt(commit, run);
  const manifests = (name: string) =>
    Promise.all(
      files
        .filter(
          (file) =>
            (file === name || file.endsWith(`/${name}`)) &&
            holdsUncounted(rootOf(file)),
        )
        .map(
          async (file) =>
            [
              rootOf(file),
              await run(["git", "show", `${commit}:${file}`]),
            ] as const,
        ),
    );
  const packages = uncountedPackagesOf(
    await manifests("package.json"),
    files.includes("bun.lock")
      ? await run(["git", "show", `${commit}:bun.lock`])
      : "",
  );
  return new Set([
    ...packages,
    ...uncountedCratesOf(await manifests("Cargo.toml")),
  ]);
};

/** Each blob tracked at `commit`, by path. */
const blobsAt = async (
  commit: string,
  run: typeof runCommand,
): Promise<Map<string, string>> =>
  new Map(
    (await run(["git", "ls-tree", "-r", "-z", commit]))
      .split("\0")
      .flatMap((entry) => {
        const match = /^\d+ blob ([0-9a-f]+)\t(.*)$/su.exec(entry);
        const [, blob, path] = match ?? [];
        return blob === undefined || path === undefined
          ? []
          : [[path, blob] as const];
      }),
  );

/** `objects` as git reads them on its stdin, one a line. */
const lines = (objects: readonly string[]) =>
  new TextEncoder().encode(objects.map((object) => `${object}\n`).join(""));

/**
 * Fetches those of `blobs` a partial clone, as approve keeps, lacks: in a few
 * fetches, where reading them one at a time would fetch each on its own.
 */
const fetchMissing = async (
  blobs: readonly string[],
  run: typeof runCommand,
): Promise<void> => {
  const child = Bun.spawn(
    ["git", "cat-file", "--batch-check=%(objectname) %(objecttype)"],
    {
      // biome-ignore lint/style/noProcessEnv: git runs as this does, but asks no remote for what it lacks
      env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
      stderr: "pipe",
      stdin: lines(blobs),
      stdout: "pipe",
    },
  );
  const [output, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) {
    throw new Error(`git cat-file --batch-check exited ${code}: ${stderr}`);
  }
  const missing = output
    .split("\n")
    .filter((line) => line.endsWith(" missing"))
    .map((line) => line.slice(0, line.indexOf(" ")));
  for (let start = 0; start < missing.length; start += 500) {
    await run([
      "git",
      "-c",
      "fetch.negotiationAlgorithm=noop",
      "fetch",
      "-q",
      "--no-tags",
      "--no-write-fetch-head",
      "--recurse-submodules=no",
      "--filter=blob:none",
      "origin",
      ...missing.slice(start, start + 500),
    ]);
  }
};

/** The text of each of `blobs`, by blob, read in one `git cat-file`. */
const textsOf = async (
  blobs: readonly string[],
  run: typeof runCommand,
): Promise<Map<string, string>> => {
  if (blobs.length === 0) {
    return new Map();
  }
  await fetchMissing(blobs, run);
  const child = Bun.spawn(["git", "cat-file", "--batch"], {
    stderr: "pipe",
    stdin: lines(blobs),
    stdout: "pipe",
  });
  const [output, stderr, code] = await Promise.all([
    new Response(child.stdout).bytes(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) {
    throw new Error(`git cat-file --batch exited ${code}: ${stderr}`);
  }
  const decoder = new TextDecoder();
  const texts = new Map<string, string>();
  let at = 0;
  for (const blob of blobs) {
    const end = output.indexOf(10, at);
    const header = decoder.decode(output.subarray(at, end));
    const size = /^[0-9a-f]+ blob (\d+)$/u.exec(header)?.[1];
    if (size === undefined) {
      throw new Error(`git cat-file has no blob ${blob}: ${header}`);
    }
    const start = end + 1;
    texts.set(
      blob,
      decoder.decode(output.subarray(start, start + Number(size))),
    );
    at = start + Number(size) + 1;
  }
  return texts;
};

/**
 * Each use in the code of each of `wanted`, packages by root (`.` for the
 * repository's), at `commit`.
 */
export const packageUses = async (
  commit: string,
  wanted: readonly string[],
  run: typeof runCommand = runCommand,
): Promise<Map<string, PlacedUse[]>> => {
  const blobs = await blobsAt(commit, run);
  const roots = rootsOf([...blobs.keys()]);
  const uncounted = await uncountedPackagesAt(commit, run);
  const wantedRoots = new Set(wanted);
  const read = [...blobs].filter(
    ([path]) => readsUses(path) && wantedRoots.has(packageOf(path, roots)),
  );
  const texts = await textsOf(
    read.map(([, blob]) => blob),
    run,
  );
  return new Map(
    wanted.map((root) => [
      root,
      read.flatMap(([path, blob]) =>
        packageOf(path, roots) === root
          ? usesInFile(path, textOf(texts, blob), uncounted)
          : [],
      ),
    ]),
  );
};

/** `blob`'s text in `texts`, which holds every blob asked for. */
const textOf = (texts: ReadonlyMap<string, string>, blob: string): string => {
  const text = texts.get(blob);
  if (text === undefined) {
    throw new Error(`git cat-file gave no text for blob ${blob}`);
  }
  return text;
};
