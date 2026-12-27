/**
 * Lists what a job of a workflow that can publish or push does that could run
 * a dependency's code beside its keys: installing packages, running their
 * tools, keeping git's credentials where such code could read them, or taking
 * an artifact by a name another job could upload. Every step of a job shares
 * one machine, so a key given to a later step is within reach of an earlier
 * one. Prints one `job step: what` line each; none is a pass.
 *
 *   bun publish-jobs-run-no-dependencies.ts <workflow>
 *
 * A job can publish if it names an environment, reads a secret, or gets a
 * token that writes.
 */
import { readFileSync } from "node:fs";
import { parse } from "yaml";

type Step = {
  readonly run?: string;
  readonly uses?: string;
  readonly with?: Readonly<Record<string, unknown>>;
};
type Job = {
  readonly environment?: unknown;
  readonly permissions?: unknown;
  readonly steps?: readonly Step[];
};

const file = process.argv[2];
if (file === undefined) {
  throw new Error("usage: publish-jobs-run-no-dependencies.ts <workflow>");
}

const { jobs } = parse(readFileSync(file, "utf8")) as {
  readonly jobs: Readonly<Record<string, Job>>;
};

const SECRET = /\bsecrets\b(?!\.github_token\b)/iu;
const INSTALLS =
  /\b(?:bun|npm|pnpm|yarn)\s+(?:install|i|ci|add|x|exec|run)\b|\b(?:bunx|npx|turbo)\b|node_modules|\.sh\s+"?(?:pack|make)\b/u;

const canPublish = (job: Job): boolean =>
  job.environment !== undefined ||
  SECRET.test(JSON.stringify(job)) ||
  /"write(?:-all)?"/u.test(JSON.stringify(job.permissions ?? {}));

const problem = ({ run, uses, with: inputs }: Step): string | undefined => {
  // An action can be given a command to run, as changesets/action is.
  if (INSTALLS.test([run, ...Object.values(inputs ?? {})].join("\n"))) {
    return "runs a dependency's code";
  } else if (
    uses?.startsWith("actions/checkout@") === true &&
    inputs?.["persist-credentials"] !== false
  ) {
    return "a checkout that keeps git's credentials";
  } else if (
    uses?.startsWith("actions/download-artifact@") === true &&
    inputs?.["artifact-ids"] === undefined &&
    /^$|github\.run_id/iu.test(String(inputs?.["run-id"] ?? ""))
  ) {
    return "an artifact of this run taken by name, which any job can upload";
  } else {
    return undefined;
  }
};

const publishing = Object.entries(jobs).filter(([, job]) => canPublish(job));
if (publishing.length === 0) {
  process.stdout.write("no job can publish, so this checked nothing\n");
}
for (const [name, job] of publishing) {
  for (const [i, step] of (job.steps ?? []).entries()) {
    const found = problem(step);
    if (found !== undefined) {
      process.stdout.write(`${name} ${i}: ${found}\n`);
    }
  }
}
