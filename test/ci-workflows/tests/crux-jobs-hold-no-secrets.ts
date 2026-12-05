/**
 * Lists what reaches a job on our own runners that a pull request's code
 * could take: a secret, a token that writes, or git's credentials. Crux runs
 * every pull request's code, and what one run leaves there the next run
 * meets, so a secret there is a secret every pull request can reach. See
 * platform/core/engine/docs/BUILD-MACHINE.md#secrets-stay-off-crux. Prints
 * one `workflow job what` line each; none is a pass.
 *
 *   bun crux-jobs-hold-no-secrets.ts <workflows dir>
 *
 * Fails closed: any runner GitHub doesn't host counts as ours, however its
 * labels are spelled; a reusable workflow it can't read, a `.yaml` workflow
 * and any YAML anchor, alias, tag or merge key are listed too.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isAlias, isScalar, parseDocument, visit } from "yaml";

type Step = { readonly uses?: unknown; readonly with?: unknown };
type Job = {
  readonly permissions?: unknown;
  readonly "runs-on"?: unknown;
  readonly steps?: unknown;
  readonly uses?: unknown;
};
type Workflow = {
  readonly jobs?: unknown;
  readonly permissions?: unknown;
};

const dir = process.argv[2];
if (dir === undefined) {
  throw new Error("usage: crux-jobs-hold-no-secrets.ts <workflows dir>");
}

// The benchmarks sign in to a throwaway Slack test workspace from crux, which
// is what they measure. Its cookie reaches nothing else.
const ALLOWED_SECRETS: Record<string, RegExp> = {
  "benchmarks.yml crux": /\bsecrets\.BENCH_SLACK_(?:WORKSPACE|COOKIE)\b/gu,
};
// Writes a job on crux keeps. engine.yml's build queues compiles by canceling
// runs and reports a held compile on the commit; engine-release.yml's build
// reports its own. Neither changes code, publishes or reaches a secret.
const ALLOWED_WRITES: Record<string, readonly string[]> = {
  "engine-release.yml release": ["statuses"],
  "engine.yml build": ["actions", "statuses"],
};

// Any secret but GITHUB_TOKEN, in any form: `secrets.X`, `secrets['X']`,
// `toJSON(secrets)`, `secrets: inherit`. Contexts ignore case, so this does
// too.
const SECRET = /\bsecrets\b(?!\.github_token\b)/iu;
// A runner GitHub hosts, not one of ours.
const GITHUB_HOSTED = /^(?:ubuntu|windows|macos)-[0-9a-z.-]+$/u;
const LOCAL_WORKFLOW = /^\.\/\.github\/workflows\/([^/]+\.yml)$/u;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const findings: string[] = [];
const files = readdirSync(dir);
for (const file of files.filter((name) => name.endsWith(".yaml"))) {
  findings.push(`${file} - a .yaml workflow, which this check doesn't read`);
}
const workflows = new Map<string, Workflow>();
for (const file of files.filter((name) => name.endsWith(".yml")).sort()) {
  const document = parseDocument(readFileSync(join(dir, file), "utf8"), {
    merge: false,
  });
  for (const error of document.errors) {
    findings.push(`${file} - YAML that doesn't parse: ${error.message}`);
  }
  // GitHub doesn't expand YAML's merge keys as a parser may, so what this
  // reads could differ from what runs. The workflows need none.
  let anchors = false;
  visit(document, {
    Node(_, node) {
      if (
        isAlias(node) ||
        ("anchor" in node && node.anchor) ||
        ("tag" in node && node.tag)
      ) {
        anchors = true;
      }
    },
    Pair(_, pair) {
      if (isScalar(pair.key) && pair.key.value === "<<") {
        anchors = true;
      }
    },
  });
  if (anchors) {
    findings.push(
      `${file} - a YAML anchor, alias, tag or merge key, which GitHub doesn't expand like this check`,
    );
  }
  const workflow: unknown = document.toJS();
  workflows.set(file, isObject(workflow) ? workflow : {});
}

// Whether a job runs on our runners: anything but one GitHub-hosted label,
// a list or an expression included. A call to a local workflow runs on its
// callee's runners, which this reads as that workflow's own jobs.
const onOurRunners = (job: Job): boolean =>
  !(typeof job.uses === "string" && LOCAL_WORKFLOW.test(job.uses)) &&
  !(typeof job["runs-on"] === "string" && GITHUB_HOSTED.test(job["runs-on"]));

// Each scope a job's token may write, `write-all` and a null as `*`.
const writeScopes = (permissions: unknown): string[] => {
  if (permissions === "read-all") {
    return [];
  } else if (typeof permissions === "string" || !isObject(permissions)) {
    return ["*"];
  }
  return Object.entries(permissions)
    .filter(([, access]) => access !== "read" && access !== "none")
    .map(([scope]) => scope);
};

for (const [file, workflow] of workflows) {
  const top = JSON.stringify({ ...workflow, jobs: undefined });
  if (!isObject(workflow.jobs)) {
    continue;
  }
  for (const [name, value] of Object.entries(workflow.jobs)) {
    const where = `${file} ${name}`;
    if (!isObject(value)) {
      findings.push(`${where} a job this check can't read`);
      continue;
    }
    const job = value as Job;
    if (typeof job.uses === "string" && !LOCAL_WORKFLOW.test(job.uses)) {
      findings.push(
        `${where} a reusable workflow this check doesn't read, ${job.uses}`,
      );
      continue;
    }
    if (!onOurRunners(job)) {
      continue;
    }
    // The workflow's own env, defaults and permissions reach every job.
    const own = JSON.stringify(job).replace(
      ALLOWED_SECRETS[where] ?? /(?!)/u,
      "",
    );
    if (SECRET.test(top) || SECRET.test(own)) {
      findings.push(`${where} reads a secret`);
    }
    const permissions =
      "permissions" in job ? job.permissions : workflow.permissions;
    if (permissions === undefined) {
      findings.push(
        `${where} names no permissions, so it gets the repository's default`,
      );
    } else {
      const allowed = ALLOWED_WRITES[where] ?? [];
      for (const scope of writeScopes(permissions)) {
        if (!allowed.includes(scope)) {
          findings.push(`${where} gets a token that writes ${scope}`);
        }
      }
    }
    const steps = Array.isArray(job.steps) ? job.steps : [];
    for (const [i, step] of steps.entries()) {
      if (!isObject(step)) {
        findings.push(`${where} ${i}: a step this check can't read`);
        continue;
      }
      const { uses, with: inputs } = step as Step;
      if (
        typeof uses === "string" &&
        /^actions\/checkout@/iu.test(uses) &&
        !(
          isObject(inputs) &&
          String(inputs["persist-credentials"]).toLowerCase() === "false"
        )
      ) {
        findings.push(`${where} ${i}: a checkout that keeps git's credentials`);
      }
    }
  }
}

process.stdout.write(findings.map((line) => `${line}\n`).join(""));
