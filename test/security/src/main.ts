/**
 * The security gate's entry point, run by `.github/workflows/security-gate.yml`
 * from main's checkout. It reads the pull request only as data: the diff
 * between two commits and the text of its comments.
 *
 *   bun src/main.ts --repository o/r --pull-request 1 --base <sha> --head <sha> \
 *     --target <branch> --default-branch main \
 *     --comments comments.json --keys-url <url> --summary summary.md
 *
 * `--target` is the branch the pull request is into: anything but
 * `--default-branch` fails, and `--base` must be that branch.
 *
 * Each `--keys-url` serves the approvers' armored public keys. They can be
 * anywhere: only a subkey of a primary key in `approvers.txt` counts. They are
 * fetched only when a change needs approval and a comment holds a signature,
 * and the gate needs one of them to answer.
 *
 * Prints the commit status to post as JSON: `{"state", "description"}`.
 * `approve` finds the same findings itself, with ./findings.
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { z } from "zod";
import { isApproved, signaturesIn } from "./approval";
import { findingsBetween, OWN_CHECKOUT } from "./findings-between";
import { heldFingerprint } from "./held-fingerprint";
import { mergedOnto } from "./merged-onto";
import { runCommand } from "./run-command";
import { intoDefaultBranch, mergesInto, verdict } from "./verdict";
import { coveringCommits } from "./writeback-chain";

// The security gate workflow's list of the head's stamped write-backs.
const writebackStamps = z.array(z.string().regex(/^[0-9a-f]{40}$/u));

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
    "default-branch": { type: "string" },
    head: { type: "string" },
    "keys-url": { multiple: true, type: "string" },
    "pull-request": { type: "string" },
    repository: { type: "string" },
    summary: { type: "string" },
    target: { type: "string" },
    // writebackStamps: the commits Write back pushed, by their stamps.
    "writeback-stamps": { type: "string" },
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

const wrongTarget = intoDefaultBranch(
  required("target"),
  required("default-branch"),
);
if (wrongTarget !== undefined) {
  await writeFile(required("summary"), wrongTarget.summary);
  process.stdout.write(
    `${JSON.stringify({ description: wrongTarget.description, state: wrongTarget.state })}\n`,
  );
  process.exit(0);
}

const head = required("head");
const pullRequest = {
  pullRequest: Number.parseInt(required("pull-request"), 10),
  repository: required("repository"),
};
const base = required("base");
// What merging it lands, so its code is held to main's policy as it is now,
// not to the one it branched from.
const judged = await mergedOnto(base, head);
if (judged === undefined) {
  const conflict = mergesInto(required("default-branch"));
  await writeFile(required("summary"), conflict.summary);
  process.stdout.write(
    `${JSON.stringify({ description: conflict.description, state: conflict.state })}\n`,
  );
  process.exit(0);
}
const findings = await findingsBetween(base, judged, OWN_CHECKOUT);
const comments = commentPages
  .parse(JSON.parse(await readFile(required("comments"), "utf8")))
  .flat()
  .map((comment) => comment.body);
const fingerprints = (await readFile(required("approvers"), "utf8"))
  .split("\n")
  .filter((line) => line !== "" && !line.startsWith("#"));
const signatures = signaturesIn(comments);
const stamped = new Set(
  values["writeback-stamps"] === undefined
    ? []
    : writebackStamps.parse(
        JSON.parse(await readFile(values["writeback-stamps"], "utf8")),
      ),
);
const approved =
  findings.refused.length === 0 &&
  findings.held.length > 0 &&
  signatures.length > 0 &&
  (await withKeys(required("keys-url"), async (keys) => {
    // What it needs signed, by fingerprint, for as long as that stays the
    // same; or, as approvals were signed before, the head or a write-back's
    // parent the approval carries over from.
    const heads = await coveringCommits(head, stamped, {
      findingsBetween: async (from, to) => {
        const { held, refused } = await findingsBetween(from, to, OWN_CHECKOUT);
        return held.length + refused.length;
      },
      parentsOf: async (commit) =>
        (await runCommand(["git", "rev-list", "--parents", "-n", "1", commit]))
          .trim()
          .split(" ")
          .slice(1),
    });
    return isApproved(
      [
        {
          ...pullRequest,
          held: await heldFingerprint(findings.held, base, judged),
        },
        ...heads.map((covering) => ({ ...pullRequest, head: covering })),
      ],
      signatures,
      { fingerprints, keys },
    );
  }));
const result = verdict(findings, approved);
await writeFile(required("summary"), result.summary);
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

async function download(url: string): Promise<string> {
  const response = await fetch(url);
  if (response.ok) {
    return response.text();
  } else {
    throw new Error(`${url} answered ${response.status}`);
  }
}
