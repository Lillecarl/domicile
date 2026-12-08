/**
 * Lists every step or job `uses:` that names a third-party Action or reusable
 * workflow by anything but a full commit SHA, and every job `container` or
 * `services` image named by anything but a sha256 digest. A tag or branch can
 * be moved by whoever controls that repository, and the next run would run
 * what it now points at, with this repository's secrets. Local Actions
 * (`./…`) are fine.
 *
 * Usage: bun actions-are-pinned.ts <workflows-dir | action.yml>...
 * Prints one finding per line and exits 0; the test compares the output.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

const paths = process.argv.slice(2);
if (paths.length === 0) {
  throw new Error(
    "usage: bun actions-are-pinned.ts <workflows-dir | action.yml>...",
  );
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const PINNED = /^[^@\s]+@[0-9a-f]{40}$/u;
const DOCKER_PINNED = /^docker:\/\/[^@\s]+@sha256:[0-9a-f]{64}$/u;
const IMAGE_PINNED = /^(?:docker:\/\/)?[^@\s]+@sha256:[0-9a-f]{64}$/u;

const findings: string[] = [];
const check = (file: string, where: string, uses: unknown) => {
  if (uses === undefined) {
    return;
  }
  if (typeof uses !== "string") {
    findings.push(`${file} ${where} uses something this check can't read`);
  } else if (
    !uses.startsWith("./") &&
    !PINNED.test(uses) &&
    !DOCKER_PINNED.test(uses)
  ) {
    findings.push(`${file} ${where} uses ${uses}, not a commit`);
  }
};

/** A job's `container` or one of its `services`: a name, or `{ image }`. */
const checkImage = (file: string, where: string, value: unknown) => {
  if (value === undefined) {
    return;
  }
  const image = isObject(value) ? value.image : value;
  if (typeof image !== "string") {
    findings.push(`${file} ${where} runs an image this check can't read`);
  } else if (!IMAGE_PINNED.test(image)) {
    findings.push(`${file} ${where} runs ${image}, not a digest`);
  }
};

const files = paths.flatMap((path) =>
  statSync(path).isDirectory()
    ? readdirSync(path)
        .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
        .sort()
        .map((name) => ({ at: join(path, name), file: name }))
    : [{ at: path, file: path }],
);

for (const { file, at } of files) {
  const workflow: unknown = Bun.YAML.parse(readFileSync(at, "utf8"));
  if (/^action\.ya?ml$/u.test(basename(at))) {
    // An action: a composite one keeps its steps under `runs`, and a docker
    // one its image, as a `docker://` reference to pull or else the action's own
    // Dockerfile, built from this repository.
    const runs = isObject(workflow) ? workflow.runs : undefined;
    if (!isObject(runs)) {
      findings.push(`${file} has no runs this check can read`);
    } else if (runs.steps !== undefined && !Array.isArray(runs.steps)) {
      findings.push(`${file} runs.steps is not a list`);
    } else {
      (runs.steps ?? []).forEach((step: unknown, index: number) => {
        check(file, `runs.steps[${index}]`, isObject(step) ? step.uses : step);
      });
      if (
        runs.image !== undefined &&
        (typeof runs.image !== "string" ||
          runs.image.toLowerCase().startsWith("docker://"))
      ) {
        checkImage(file, "runs.image", runs.image);
      }
    }
    continue;
  }
  if (!isObject(workflow) || !isObject(workflow.jobs)) {
    findings.push(`${file} has no jobs this check can read`);
    continue;
  }
  for (const [name, job] of Object.entries(workflow.jobs)) {
    if (!isObject(job)) {
      findings.push(`${file} ${name} is a job this check can't read`);
      continue;
    }
    check(file, `${name}`, job.uses);
    checkImage(file, `${name}.container`, job.container);
    if (job.services !== undefined && !isObject(job.services)) {
      findings.push(`${file} ${name}.services is not a map`);
    }
    for (const [service, value] of Object.entries(
      isObject(job.services) ? job.services : {},
    )) {
      checkImage(file, `${name}.services.${service}`, value);
    }
    if (job.steps !== undefined && !Array.isArray(job.steps)) {
      findings.push(`${file} ${name}.steps is not a list`);
      continue;
    }
    (job.steps ?? []).forEach((step: unknown, index: number) => {
      check(file, `${name}.steps[${index}]`, isObject(step) ? step.uses : step);
    });
  }
}

process.stdout.write(findings.map((line) => `${line}\n`).join(""));
