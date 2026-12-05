/**
 * Lists what may restore the Actions cache in a job that can ship, write or
 * hold a secret, outside an unprivileged pull request run. Any job on main's
 * ref can write main's cache, the security gate's parsing job among them, and
 * a pull request's run restores its base's, so what such a job restores can be
 * anyone's. Prints one `workflow job what` line each; none is a
 * pass.
 *
 *   bun privileged-jobs-restore-no-cache.ts <workflows dir>
 *
 * Fails closed: in a privileged workflow, an action it doesn't know, a local
 * action and a remote reusable workflow are listed too, as is any `.yaml`
 * workflow, which it doesn't read.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isAlias, isScalar, parseDocument, visit } from "yaml";

type Step = {
  readonly if?: unknown;
  readonly name?: string;
  readonly uses?: string;
  readonly with?: Record<string, unknown>;
};
type Permissions = unknown;
type Job = {
  readonly environment?: unknown;
  readonly if?: unknown;
  readonly permissions?: Permissions;
  readonly "runs-on"?: unknown;
  readonly secrets?: unknown;
  readonly steps?: readonly Step[];
  readonly uses?: string;
};
type Workflow = {
  readonly jobs?: Record<string, Job>;
  readonly on?: unknown;
  readonly permissions?: Permissions;
};

const dir = process.argv[2];
if (dir === undefined) {
  throw new Error("usage: privileged-jobs-restore-no-cache.ts <workflows dir>");
}

const findings: string[] = [];
const files = readdirSync(dir);
for (const file of files.filter((name) => name.endsWith(".yaml"))) {
  findings.push(`${file} - a .yaml workflow, which this check doesn't read`);
}
const texts = new Map(
  files
    .filter((file) => file.endsWith(".yml"))
    .map((file) => [file, readFileSync(join(dir, file), "utf8")]),
);
// Bun expands YAML merge keys, even quoted or in flow, and GitHub doesn't, so
// what this reads could differ from what runs. The workflows need no anchors
// or tags, so any anchor, alias, tag (`!!merge`) or `<<` key, read from the
// syntax tree, is listed.
for (const [file, text] of texts) {
  const document = parseDocument(text, { merge: false });
  for (const error of document.errors) {
    findings.push(`${file} - YAML that doesn't parse: ${error.message}`);
  }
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
}
const workflows = new Map(
  [...texts].map(([file, text]) => [file, Bun.YAML.parse(text) as Workflow]),
);

// Can write, mint an OIDC token, or both: anything but reading or nothing.
const writes = (permissions: Permissions): boolean =>
  typeof permissions === "string"
    ? permissions !== "read-all"
    : typeof permissions !== "object" ||
      permissions === null ||
      Object.values(permissions).some(
        (access) => access !== "read" && access !== "none",
      );

// Any secret but GITHUB_TOKEN, in any form: `secrets.X`, `secrets['X']`,
// `toJSON(secrets)`, `secrets: inherit`. Read from the text, comments and
// all, where a mention only makes the check stricter, and from what it
// parses to, where YAML's escapes are undone.
// Contexts ignore case, so this does too.
const SECRET = /\bsecrets\b(?!\.github_token\b)/iu;

// A runner GitHub hosts, not one of ours, which keeps what it ran. A job that
// calls a local workflow runs on its callee's runners, which this reads; one
// that calls any other, even this repository's by its full name, may run
// anywhere.
const LOCAL_WORKFLOW = /^\.\/\.github\/workflows\/([^/]+\.yml)$/u;
const GITHUB_HOSTED = /^ubuntu-[0-9a-z.-]+$/u;
const githubHosted = (job: Job): boolean =>
  (typeof job.uses === "string" && LOCAL_WORKFLOW.test(job.uses)) ||
  (typeof job["runs-on"] === "string" && GITHUB_HOSTED.test(job["runs-on"]));

// A workflow that can ship, write or holds a secret. A job with no
// permissions anywhere gets the repository's default, which may write.
const privileged = new Set(
  [...workflows]
    .filter(
      ([file, workflow]) =>
        SECRET.test(texts.get(file) ?? "") ||
        SECRET.test(JSON.stringify(workflow)) ||
        (workflow.permissions !== undefined && writes(workflow.permissions)) ||
        Object.values(workflow.jobs ?? {}).some(
          (job) =>
            job.environment !== undefined ||
            !githubHosted(job) ||
            (job.permissions !== undefined && writes(job.permissions)) ||
            (workflow.permissions === undefined &&
              job.permissions === undefined),
        ),
    )
    .map(([file]) => file),
);
// And every workflow such a workflow calls, or that calls one, transitively:
// a caller's jobs and its callee's share artifacts either way.
const calls = [...workflows].flatMap(([file, workflow]) =>
  Object.values(workflow.jobs ?? {}).flatMap((job) => {
    const called =
      typeof job.uses === "string"
        ? job.uses.match(LOCAL_WORKFLOW)?.[1]
        : undefined;
    return called === undefined ? [] : [[file, called] as const];
  }),
);
for (let grew = true; grew; ) {
  grew = false;
  for (const [workflow, called] of calls) {
    if (privileged.has(workflow) !== privileged.has(called)) {
      privileged.add(workflow);
      privileged.add(called);
      grew = true;
    }
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// A condition that leads with a test: that test, alone or and-ed with more,
// never or-ed, bare or in one `${{ }}` with nothing around it. Text outside
// `${{ }}` is a string, which is true.
const leadsWith =
  (test: string) =>
  (condition: unknown): boolean => {
    const and = new RegExp(`^${test}( && [^|$\\{}\\n]+)?$`, "u");
    return (
      typeof condition === "string" &&
      (and.test(condition) ||
        (condition.startsWith("${{ ") &&
          condition.endsWith(" }}") &&
          and.test(condition.slice(4, -3))))
    );
  };
const onlyOnPullRequests = leadsWith("github\\.event_name == 'pull_request'");
const neverOnPullRequests = leadsWith(
  "github\\.event_name (?:!= 'pull_request'|== 'push')",
);

// A job whose pull request run can't write, mint a token or read a secret:
// read or no permissions, given in the job or the workflow (a job's null
// counts as writing), no secret in either, no environment but `publish`,
// which only main may use, and a runner GitHub hosts, not one of ours.
const unprivilegedOnPullRequests = (workflow: Workflow, job: Job): boolean => {
  const permissions =
    "permissions" in job ? job.permissions : workflow.permissions;
  return (
    permissions !== undefined &&
    !writes(permissions) &&
    !SECRET.test(JSON.stringify({ ...workflow, jobs: undefined })) &&
    !SECRET.test(JSON.stringify(job)) &&
    (job.environment === undefined || job.environment === "publish") &&
    (typeof job.uses === "string"
      ? LOCAL_WORKFLOW.test(job.uses)
      : githubHosted(job))
  );
};

// A pull request's run restores its base's cache, and its jobs pass each
// other artifacts and outputs, so a job or step is held to pull requests only
// where every job that may run on one is unprivileged there.
const pullRequestJobsUnprivileged = (workflow: Workflow): boolean =>
  isObject(workflow.jobs) &&
  Object.values(workflow.jobs).every(
    (job) =>
      isObject(job) &&
      (neverOnPullRequests(job.if) ||
        unprivilegedOnPullRequests(workflow, job as Job)),
  );
// A pull request's run is a workflow it triggers and every workflow that one
// calls, transitively. This holds over every such run this workflow is in.
const reach = (
  from: string,
  step: (edge: readonly [string, string]) => readonly [string, string],
): Set<string> => {
  const seen = new Set([from]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const edge of calls) {
      const [here, next] = step(edge);
      if (seen.has(here) && !seen.has(next)) {
        seen.add(next);
        grew = true;
      }
    }
  }
  return seen;
};
// Read as triggered when `on` can't be read.
const onPullRequests = (workflow: Workflow | undefined): boolean => {
  const on: unknown = workflow?.on;
  if (typeof on === "string") {
    return on === "pull_request";
  }
  if (Array.isArray(on)) {
    return (
      on.includes("pull_request") ||
      !on.every((event) => typeof event === "string")
    );
  }
  return !isObject(on) || "pull_request" in on;
};
const pullRequestRunUnprivileged = (file: string): boolean =>
  [...reach(file, ([workflow, called]) => [called, workflow])]
    .filter((root) => onPullRequests(workflows.get(root)))
    .flatMap((root) => [...reach(root, (edge) => edge)])
    .every((member) => {
      const workflow = workflows.get(member);
      return workflow !== undefined && pullRequestJobsUnprivileged(workflow);
    });

// setup-bun's `no-cache` outside a pull request, which holds only where the
// pull request run is unprivileged (`pullRequestRunUnprivileged`).
const NOT_ON_PULL_REQUESTS =
  /^\$\{\{\s*github\.event_name != 'pull_request'\s*\}\}$/u;

// Actions that restore nothing from the Actions cache.
const RESTORE_NOTHING = new Set([
  "actions/cache/save",
  "actions/checkout",
  "actions/create-github-app-token",
  "actions/download-artifact",
  "actions/upload-artifact",
  "cachix/install-nix-action",
  "changesets/action",
  "dtolnay/rust-toolchain",
  "superfly/flyctl-actions/setup-flyctl",
]);

// Actions whose job is to restore the cache.
const CACHES = new Set([
  "actions/cache",
  "actions/cache/restore",
  "swatinem/rust-cache",
]);

// Why a step outside a pull request may restore the cache, or nothing.
// The runner reads `with` keys ignoring case, so this reads them lowercased.
const restores = (
  step: Step,
  pullRequestsUnprivileged: boolean,
): string | undefined => {
  const action = step.uses?.split("@")[0]?.toLowerCase();
  const inputs = isObject(step.with)
    ? Object.fromEntries(
        Object.entries(step.with).map(([key, value]) => [
          key.toLowerCase(),
          value,
        ]),
      )
    : step.with;
  if (action === undefined || RESTORE_NOTHING.has(action)) {
    return undefined;
  } else if (CACHES.has(action)) {
    return "restores the Actions cache";
  } else if (action === "oven-sh/setup-bun") {
    const noCache = inputs?.["no-cache"];
    return noCache === true ||
      noCache === "true" ||
      (pullRequestsUnprivileged &&
        typeof noCache === "string" &&
        NOT_ON_PULL_REQUESTS.test(noCache))
      ? undefined
      : "restores bun's cache";
  } else if (action === "actions/setup-node") {
    return inputs?.["package-manager-cache"] === false &&
      inputs.cache === undefined
      ? undefined
      : "restores a package manager's cache";
  } else if (action.startsWith("./")) {
    return "a local action, which this check doesn't read";
  } else {
    return "an action this check doesn't know restores nothing";
  }
};

for (const file of [...privileged].sort()) {
  const workflow = workflows.get(file) ?? {};
  const jobs: unknown = workflow.jobs;
  const pullRequestsOnly = pullRequestRunUnprivileged(file);
  if (!isObject(jobs)) {
    findings.push(`${file} - no jobs this check can read`);
    continue;
  }
  for (const [name, job] of Object.entries(jobs)) {
    if (!isObject(job)) {
      findings.push(`${file} ${name} a job this check can't read`);
      continue;
    }
    if (
      job.uses !== undefined &&
      !(typeof job.uses === "string" && LOCAL_WORKFLOW.test(job.uses))
    ) {
      findings.push(
        `${file} ${name} a reusable workflow this check doesn't read, ${String(job.uses)}`,
      );
    }
    if (pullRequestsOnly && onlyOnPullRequests(job.if)) {
      continue;
    }
    const steps = job.steps ?? [];
    if (!Array.isArray(steps)) {
      findings.push(`${file} ${name} steps this check can't read`);
      continue;
    }
    for (const [index, step] of steps.entries()) {
      if (
        !isObject(step) ||
        (step.uses !== undefined && typeof step.uses !== "string")
      ) {
        findings.push(`${file} ${name} ${index}: a step this check can't read`);
        continue;
      }
      const why =
        pullRequestsOnly && onlyOnPullRequests(step.if)
          ? undefined
          : restores(step as Step, pullRequestsOnly);
      if (why !== undefined) {
        findings.push(
          `${file} ${name} ${String(step.name ?? step.uses ?? index)}: ${why}`,
        );
      }
    }
  }
}

process.stdout.write(findings.map((line) => `${line}\n`).join(""));
