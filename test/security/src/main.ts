/**
 * The security gate's entry point, run by `.github/workflows/security-gate.yml`
 * from main's checkout. It reads the pull request only as data: the diff
 * between two commits and the text of its comments.
 *
 *   bun src/main.ts --repository o/r --pull-request 1 --base <sha> --head <sha> \
 *     --comments comments.json --keys-url <url> --summary summary.md \
 *     [--report report.json]
 *
 * Each `--keys-url` serves the approvers' armored public keys. They can be
 * anywhere: only a subkey of a primary key in `approvers.txt` counts. They are
 * fetched only when a change needs approval and a comment holds a signature,
 * and the gate needs one of them to answer.
 *
 * Prints the commit status to post as JSON: `{"state", "description"}`.
 * `--report` also writes the findings, each with what an approver checks, for
 * `approve` to show (`{"head", "findings": [{rule, path, why, verify}]}`).
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { z } from "zod";
import { addedLines, binaryFiles } from "./added-lines";
import { isApproved, signaturesIn } from "./approval";
import { CAPABILITIES } from "./capabilities";
import { capabilityFindings } from "./capability-findings";
import { changedContents } from "./changed-contents";
import { changedFiles } from "./changed-files";
import { engineFootprintFindings } from "./engine-footprint";
import { fileModes } from "./file-modes";
import { hiddenTextFindings } from "./hidden-text";
import { verifyFor } from "./rules";
import { runCommand } from "./run-command";
import { sensitivePathFindings } from "./sensitive-paths";
import { SUPPLY_CHAIN_FILES, supplyChainFindings } from "./supply-chain";
import { unreadableCodeFindings } from "./unreadable-code";
import { verdict } from "./verdict";

const footprint = z.object({ directories: z.array(z.string()) });

const capabilityMap = z.record(z.string(), z.array(z.enum(CAPABILITIES)));

// `gh api --paginate --slurp repos/<repo>/issues/<n>/comments`: one array per page.
const commentPages = z.array(z.array(z.object({ body: z.string() })));

const { values } = parseArgs({
  options: {
    // A test's own; the gate trusts the repository's list.
    approvers: {
      default: join(import.meta.dir, "..", "approvers.txt"),
      type: "string",
    },
    base: { type: "string" },
    comments: { type: "string" },
    head: { type: "string" },
    "keys-url": { multiple: true, type: "string" },
    "pull-request": { type: "string" },
    report: { type: "string" },
    repository: { type: "string" },
    summary: { type: "string" },
  },
  strict: true,
});

const required = <K extends keyof typeof values>(
  name: K,
): NonNullable<(typeof values)[K]> => {
  const value = values[name];
  if (value === undefined) {
    throw new Error(`--${name} is required`);
  } else {
    return value;
  }
};

const subject = {
  head: required("head"),
  pullRequest: Number.parseInt(required("pull-request"), 10),
  repository: required("repository"),
};
const base = required("base");
const files = await changedFiles(base, subject.head);
const added = await addedLines(base, subject.head);
const findings = [
  ...sensitivePathFindings(files),
  ...hiddenTextFindings({ added, modes: await fileModes(base, subject.head) }),
  ...unreadableCodeFindings({
    added,
    binaries: await binaryFiles(base, subject.head),
  }),
  ...supplyChainFindings(
    await changedContents(
      base,
      subject.head,
      files.filter((file) => SUPPLY_CHAIN_FILES.match(file.path)),
    ),
  ),
  ...capabilityFindings(
    added,
    await packageRoots([base, subject.head]),
    capabilityMap.parse(
      JSON.parse(
        await readFile(
          join(import.meta.dir, "..", "capabilities.json"),
          "utf8",
        ),
      ),
    ),
  ),
  ...engineFootprintFindings(
    await changedContents(
      base,
      subject.head,
      files.filter((file) => file.path.endsWith(".patch")),
    ),
    footprint.parse(
      JSON.parse(
        await readFile(
          join(import.meta.dir, "..", "engine-footprint.json"),
          "utf8",
        ),
      ),
    ).directories,
  ),
];
const comments = commentPages
  .parse(JSON.parse(await readFile(required("comments"), "utf8")))
  .flat()
  .map((comment) => comment.body);
const fingerprints = (await readFile(required("approvers"), "utf8"))
  .split("\n")
  .filter((line) => line !== "" && !line.startsWith("#"));
const signatures = signaturesIn(comments);
const approved =
  findings.length > 0 &&
  signatures.length > 0 &&
  (await withKeys(required("keys-url"), (keys) =>
    isApproved(subject, signatures, { fingerprints, keys }),
  ));
const result = verdict(findings, approved);
await writeFile(required("summary"), result.summary);
if (values.report !== undefined) {
  await writeFile(
    values.report,
    `${JSON.stringify({
      findings: findings.map((finding) => ({
        ...finding,
        verify: verifyFor(finding.rule),
      })),
      head: subject.head,
    })}\n`,
  );
}
process.stdout.write(
  `${JSON.stringify({ description: result.description, state: result.state })}\n`,
);

/**
 * Downloads the approvers' keys from every source that answers, to files for
 * `use`. A source that fails is reported and skipped; the gate fails only when
 * none answers. A `function` so the top-level code above can call it.
 */
async function withKeys<T>(
  urls: readonly string[],
  use: (keys: readonly string[]) => Promise<T>,
): Promise<T> {
  const downloads = await Promise.allSettled(urls.map(download));
  const keys = downloads.flatMap((result, index) => {
    if (result.status === "fulfilled") {
      return [result.value];
    } else {
      process.stderr.write(
        `skipped approvers' keys from ${urls[index]}: ${result.reason}\n`,
      );
      return [];
    }
  });
  if (keys.length > 0) {
    const dir = await mkdtemp(join(tmpdir(), "domicile-gate-keys-"));
    try {
      const files = await Promise.all(
        keys.map(async (text, index) => {
          const file = join(dir, `keys-${index}.asc`);
          await writeFile(file, text);
          return file;
        }),
      );
      return await use(files);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  } else {
    throw new Error(
      `none of the approvers' key sources answered: ${urls.join(", ")}`,
    );
  }
}

/**
 * The directories holding a package.json or Cargo.toml in any of `commits`.
 * Both sides count, so neither adding nor removing a manifest moves code into
 * a package with more capabilities: a new package starts with none.
 */
async function packageRoots(commits: readonly string[]): Promise<string[]> {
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
}

async function download(url: string): Promise<string> {
  const response = await fetch(url);
  if (response.ok) {
    return response.text();
  } else {
    throw new Error(`${url} answered ${response.status}`);
  }
}
