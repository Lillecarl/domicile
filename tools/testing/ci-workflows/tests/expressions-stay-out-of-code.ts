/**
 * Lists every workflow expression, `${{ }}`, outside the few places it can't
 * become code. The runner pastes an expression's value into a script before
 * the shell reads it, so a value with a quote or `$(…)` in it runs with the
 * job's secrets; an expression can also stand in for a whole `env`, `with` or
 * `defaults.run`, name a key, choose a container, or set `BASH_ENV`. Which
 * values someone else can choose is hard to tell, so this is an allowlist:
 *
 * - `if`, `name`, `concurrency`, `outputs`, `strategy.matrix` entries,
 *   `timeout-minutes`, `continue-on-error`;
 * - one `env` value, under a name in `DATA_ENV`: never `BASH_ENV`,
 *   `NODE_OPTIONS`, `CARGO_TARGET_*_RUNNER` or another a tool reads;
 * - one `with` value, for one of this repository's workflows or an action
 *   input in `DATA_INPUTS`: never github-script's `script` or another input
 *   an action runs or downloads code from;
 * - a job's `runs-on`, only as one of the exact expressions in `RUNS_ON`.
 *
 * And a plain `runs-on` that may take a self-hosted runner other than the
 * sandbox (`crux-pr`) only in a workflow that runs on nothing but main's
 * pushes, schedules and dispatches: on any other event (a pushed tag, which
 * can name any commit, among them) it could run that event's code as the
 * person.
 *
 * Never in a key. Pass values to scripts through `env:`. Prints one
 * `workflow path` line each; none is a pass.
 *
 *   bun expressions-stay-out-of-code.ts <workflows dir>
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (dir === undefined) {
  throw new Error("usage: expressions-stay-out-of-code.ts <workflows dir>");
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const hasExpression = (value: string): boolean => value.includes("${{");

// `env` names that may take an expression: names this repository's own
// scripts read, never one a shell, a tool, the loader or the runner reads.
// Add a name here only after checking that nothing but our scripts reads it.
const DATA_ENV = new Set(
  `ACTION API APP_TOKEN ARTIFACT AUR_SSH_KEY BASE BENCH_HOST BENCH_SLACK_COOKIE BENCH_SLACK_WORKSPACE BRANCH
  CARD_OWNER CHECK CHROMIUM CRUX_SANDBOX COMMIT COMMITS DEFAULT_BRANCH DESCRIPTION DESKTOP
  DESKTOPS
  DOCS_MEDIA_R2_BUCKET DOMICILE_BUILDS_TOKEN DOMICILE_BUILD_SHA
  DOMICILE_CARGO_TARGET DOMICILE_CHROMIUM DOMICILE_COMPILE_SLOT_RANK
  DOMICILE_COMPILE_SLOT_STILL_WANTED DOMICILE_DISTROS DOMICILE_DISTRO_REPO
  DOMICILE_ENGINE_OUT DOMICILE_ENGINE_TAG DOMICILE_GUARD_CONTROL
  DOMICILE_PRERELEASE DOMICILE_PR_BASE_SHA DOMICILE_PR_HEAD_SHA
  DOMICILE_R2_BUCKET DOMICILE_RELEASE
  DOMICILE_RELEASE_DRY_RUN DOMICILE_RELEASE_TOKEN DOMICILE_REPO_URL DOMICILE_SIGNING_KEY
  DOMICILE_TREE_STILL_WANTED DOMICILE_WRITEBACK_OUT DOMICILE_WRITEBACK_TOKEN
  FILTER FLY_API_TOKEN GH_TOKEN GITHUB_TOKEN HEAD HEAD_REF HEAD_SHA JOBS KEEP
  KEY LOCK_OWNER MAIN MEDIA NIX_CACHE_SIGNING_KEY NUMBER OWNER PR PULL_REQUESTS R2_ACCESS_KEY_ID
  R2_ACCOUNT_ID R2_SECRET_ACCESS_KEY RAN RESULT RUN RUNS SAME_REPO SCENES SHA SHA256 SNAPSHOT
  STAGE STATE STEP_ASIDE TARBALL TARGET TIMES UNDER_WAYLAND_RUNTIME_DIR VERDICT VERDICTS`.split(
    /\s+/,
  ),
);

// Action inputs that may take an expression: data the action never runs or
// downloads code from, as `owner/repo[/path] input`, in lower case. Add a
// pair here only after reading what the action does with that input.
const DATA_INPUTS = new Set([
  "actions/cache key",
  "actions/cache restore-keys",
  "actions/cache/restore key",
  "actions/cache/restore restore-keys",
  "actions/cache/save key",
  "actions/checkout ref",
  "actions/checkout token",
  "actions/create-github-app-token client-id",
  "actions/create-github-app-token private-key",
  "actions/download-artifact artifact-ids",
  "actions/download-artifact github-token",
  "actions/download-artifact path",
  "actions/download-artifact run-id",
  "actions/upload-artifact name",
  "actions/upload-artifact path",
  "changesets/action github-token",
  "oven-sh/setup-bun no-cache",
]);

const DOCKER = /^docker:\/\/\S+$/;
// `owner/repo[/path]@ref`, every path segment a plain name: no `.`, `..` or
// backslash that could reach the checked-out tree.
const REMOTE_ACTION =
  /^[A-Za-z0-9][A-Za-z0-9-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+@[A-Za-z0-9_-][A-Za-z0-9._/-]*$/;

// A call to one of this repository's workflows: its inputs are checked where
// that workflow uses them.
const LOCAL_WORKFLOW = /^\.\/\.github\/workflows\/[^/]+\.ya?ml$/;

const findings: string[] = [];
const flag = (file: string, path: string[]) =>
  findings.push(`${file} ${path.join(".")}`);

// Every expression under `value`, in a key or a value, is a finding.
const forbid = (file: string, path: string[], value: unknown): void => {
  if (typeof value === "string") {
    if (hasExpression(value)) {
      flag(file, path);
    }
  } else if (Array.isArray(value)) {
    value.forEach((item, index) =>
      forbid(file, [...path, String(index)], item),
    );
  } else if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (hasExpression(key)) {
        flag(file, [...path, key]);
      }
      forbid(file, [...path, key], item);
    }
  }
};

// Expressions are allowed in values under `value`, never in its keys.
const allowValues = (file: string, path: string[], value: unknown): void => {
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      allowValues(file, [...path, String(index)], item),
    );
  } else if (isObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (hasExpression(key)) {
        flag(file, [...path, key]);
      }
      allowValues(file, [...path, key], item);
    }
  }
};

// A mapping whose own values may each be one expression, but not the mapping
// itself, a key, or anything nested.
const flatMapping = (
  file: string,
  path: string[],
  value: unknown,
  allowed: (key: string) => boolean,
): void => {
  if (value === undefined) {
    return;
  }
  if (!isObject(value)) {
    flag(file, path);
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (hasExpression(key)) {
      flag(file, [...path, key]);
    }
    if (allowed(key) && typeof item !== "object") {
      continue;
    }
    forbid(file, [...path, key], item);
  }
};

const env = (file: string, path: string[], value: unknown) =>
  flatMapping(file, path, value, (name) => DATA_ENV.has(name));

// The only expressions a job's `runs-on` may be: main's own runs on a trusted
// crux runner, which runs as the person, and every other run, every pull
// request above all, on the sandbox (`crux-pr`) or off crux. Anything else
// could steer a pull request onto a runner that runs as the person.
// The same test as cprussin/dotfiles' job-started hook on those runners.
const TRUSTED_RUN = `(github.ref == 'refs/heads/main' && contains(fromJSON('["push", "schedule", "workflow_dispatch"]'), github.event_name))`;
const RUNS_ON = new Set(
  [
    `fromJSON('["self-hosted", "crux"]') || fromJSON('["self-hosted", "crux-pr"]')`,
    `fromJSON('["self-hosted", "crux-light"]') || fromJSON('["self-hosted", "crux-pr"]')`,
    `fromJSON('["self-hosted", "crux"]') || 'ubuntu-latest'`,
  ].map((choice) => `\${{ ${TRUSTED_RUN} && ${choice} }}`),
);

// The sandbox runners' label. Every other self-hosted runner -- crux, crux-two
// and crux-light, by any label they carry (`gpu` too), or by `self-hosted`
// alone -- runs as the person (cprussin/dotfiles:
// config/machines/crux/domicile-ci.nix).
const SANDBOX_LABEL = "crux-pr";
const HOSTED = /^(?:ubuntu|windows|macos)-[0-9a-z.-]+$/u;

// Whether a workflow's `on:` holds only events whose runs are main's own:
// pushes to main, schedules and dispatches. A dispatch from another branch is
// left to the trusted runners' job-started hook.
const onlyMainEvents = (on: unknown): boolean => {
  const events = typeof on === "string" ? { [on]: null } : on;
  if (Array.isArray(events)) {
    return events.every((event) =>
      ["schedule", "workflow_dispatch"].includes(String(event)),
    );
  }
  if (!isObject(events)) {
    return false;
  }
  return Object.entries(events).every(([event, filter]) => {
    if (event === "schedule" || event === "workflow_dispatch") {
      return true;
    }
    if (event !== "push" || !isObject(filter)) {
      return false;
    }
    const keys = Object.keys(filter).filter((key) => key !== "paths");
    const branches = filter.branches;
    const mainOnly =
      Array.isArray(branches) &&
      branches.length === 1 &&
      branches[0] === "main";
    // A push with no `branches` (only `paths`, or nothing) fires on every
    // branch and tag, and one with `tags` on tags, which can name any commit.
    return (
      keys.length > 0 && keys.every((key) => key === "branches" && mainOnly)
    );
  });
};

// Whether a plain `runs-on` could land on a runner that runs as the person:
// anything but GitHub's own machines or the sandbox, in any of its forms (a
// label, a list, or `{group, labels}`).
const namesTrustedRunner = (runsOn: unknown): boolean => {
  if (runsOn === undefined) {
    return false; // a call of another workflow, which is checked itself
  }
  if (typeof runsOn === "string" && hasExpression(runsOn)) {
    return false; // an expression, held to RUNS_ON above
  }
  if (isObject(runsOn) && "group" in runsOn) {
    return true;
  }
  const labels = isObject(runsOn) ? runsOn.labels : runsOn;
  const list = Array.isArray(labels) ? labels : [labels];
  if (!list.every((label) => typeof label === "string")) {
    return true;
  }
  return !(
    list.includes(SANDBOX_LABEL) ||
    (list.length === 1 && HOSTED.test(String(list[0])))
  );
};

// Keys of a workflow, job or step whose value may be any expression.
const ANYWHERE = new Set([
  "if",
  "name",
  "run-name",
  "concurrency",
  "outputs",
  "timeout-minutes",
  "continue-on-error",
]);

// A workflow's triggers. Only a called workflow's outputs take expressions:
// data for the caller, checked where the caller uses it, as a job's are.
const triggers = (file: string, value: unknown): void => {
  const call = isObject(value) ? value.workflow_call : undefined;
  if (!isObject(value) || !isObject(call) || !isObject(call.outputs)) {
    forbid(file, ["on"], value);
    return;
  }
  const { outputs, ...rest } = call;
  forbid(file, ["on"], { ...value, workflow_call: rest });
  for (const [name, output] of Object.entries(outputs)) {
    const at = ["on", "workflow_call", "outputs", name];
    if (hasExpression(name)) {
      flag(file, at);
    }
    flatMapping(file, at, output, (key) => key === "value");
  }
};

const step = (file: string, path: string[], value: unknown): void => {
  if (!isObject(value)) {
    forbid(file, path, value);
    return;
  }
  const uses = typeof value.uses === "string" ? value.uses : undefined;
  // `owner/repo[/path]@ref`, in lower case as GitHub folds it. Nothing
  // else is normalized, so only the exact spelling in `DATA_INPUTS` matches.
  const action = uses?.split("@")[0]?.toLowerCase();
  // Only a remote action or a Docker image: a local action's `action.yml`
  // (`./…`, `$/…`) is code this check never reads.
  if (
    "uses" in value &&
    (uses === undefined || !(DOCKER.test(uses) || REMOTE_ACTION.test(uses)))
  ) {
    flag(file, [...path, "uses"]);
  }
  for (const [key, item] of Object.entries(value)) {
    const at = [...path, key];
    if (hasExpression(key)) {
      flag(file, at);
    }
    if (ANYWHERE.has(key)) {
      allowValues(file, at, item);
    } else if (key === "env") {
      env(file, at, item);
    } else if (key === "with" && action !== undefined) {
      flatMapping(file, at, item, (input) =>
        DATA_INPUTS.has(`${action} ${input.toLowerCase()}`),
      );
    } else {
      forbid(file, at, item);
    }
  }
};

const job = (file: string, path: string[], value: unknown): void => {
  if (!isObject(value)) {
    forbid(file, path, value);
    return;
  }
  const local =
    typeof value.uses === "string" && LOCAL_WORKFLOW.test(value.uses);
  for (const [key, item] of Object.entries(value)) {
    const at = [...path, key];
    if (hasExpression(key)) {
      flag(file, at);
    }
    if (ANYWHERE.has(key)) {
      allowValues(file, at, item);
    } else if (key === "env") {
      env(file, at, item);
    } else if (key === "with" && local) {
      flatMapping(file, at, item, () => true);
    } else if (
      key === "runs-on" &&
      typeof item === "string" &&
      RUNS_ON.has(item)
    ) {
      // One of the routes above.
    } else if (key === "strategy" && isObject(item)) {
      for (const [inner, setting] of Object.entries(item)) {
        if (hasExpression(inner)) {
          flag(file, [...at, inner]);
        }
        if (inner === "matrix" && isObject(setting)) {
          allowValues(file, [...at, inner], setting);
        } else {
          forbid(file, [...at, inner], setting);
        }
      }
    } else if (key === "steps" && Array.isArray(item)) {
      item.forEach((entry, index) =>
        step(file, [...at, String(entry?.name ?? index)], entry),
      );
    } else {
      forbid(file, at, item);
    }
  }
};

for (const file of readdirSync(dir).filter(
  (name) => name.endsWith(".yml") || name.endsWith(".yaml"),
)) {
  const workflow: unknown = Bun.YAML.parse(
    readFileSync(join(dir, file), "utf8"),
  );
  if (!isObject(workflow) || !isObject(workflow.jobs)) {
    findings.push(`${file} - no jobs this check can read`);
    continue;
  }
  for (const [key, item] of Object.entries(workflow)) {
    if (hasExpression(key)) {
      flag(file, [key]);
    }
    if (ANYWHERE.has(key)) {
      allowValues(file, [key], item);
    } else if (key === "env") {
      env(file, [key], item);
    } else if (key === "on") {
      triggers(file, item);
    } else if (key === "jobs" && isObject(item)) {
      for (const [name, entry] of Object.entries(item)) {
        if (hasExpression(name)) {
          flag(file, ["jobs", name]);
        }
        job(file, [name], entry);
      }
    } else {
      forbid(file, [key], item);
    }
  }
  if (!onlyMainEvents(workflow.on)) {
    for (const [name, entry] of Object.entries(workflow.jobs)) {
      if (isObject(entry) && namesTrustedRunner(entry["runs-on"])) {
        findings.push(`${file} ${name}.runs-on may take a trusted runner`);
      }
    }
  }
}

process.stdout.write(findings.map((line) => `${line}\n`).join(""));
