import type { ChangedContent } from "./changed-content";
import type { ChangedFile } from "./changed-file";
import type { Finding } from "./finding";
import { sortedKeys } from "./sorted-keys";
import { GENERATED } from "./unreadable-code";

const SENSITIVE: readonly { readonly glob: Bun.Glob; readonly why: string }[] =
  [
    {
      glob: new Bun.Glob(".github/**"),
      why: "CI runs it with this repository's secrets and on crux.",
    },
    {
      glob: new Bun.Glob("test/security/**"),
      why: "It is the security gate.",
    },
    {
      glob: new Bun.Glob(
        "{biome.json,turbo.json,bunfig.toml,renovate.json,.gitattributes,.gitmodules,**/.npmrc,test/architecture/*.json}",
      ),
      why: "It configures the other checks, installs or updates.",
    },
    ...GENERATED.map(({ check }) => ({
      glob: new Bun.Glob(check),
      why: "It proves a generated file, which the gate does not read, is what its source generates.",
    })),
  ];

/**
 * The keys of a package's policy that grant or bound what a package may do:
 * what it may use, the addresses it may name, and its layer and the
 * exceptions to it, which keep a package from reaching another's powers. Its
 * cluster reasons only explain code layout, so a change to them alone is not
 * held.
 */
const POLICY_KEYS = [
  "capabilities",
  "endpoints",
  "layer",
  "layerExceptions",
] as const;

// A package's policy is the `policy` key of its package.json.
const POLICY = new Bun.Glob("{package.json,**/package.json}");

/**
 * The policy keys of a package.json's text, as one comparable string, or
 * `undefined` if it or its policy is not a JSON object.
 */
const policyKeysOf = (text: string | undefined): string | undefined => {
  let parsed: unknown;
  try {
    // A file added or removed: its policy against none.
    parsed = JSON.parse(text ?? "{}");
  } catch {
    return undefined;
  }
  const isObject = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  if (!isObject(parsed)) {
    return undefined;
  }
  const policy = parsed.policy ?? {};
  if (!isObject(policy)) {
    return undefined;
  }
  return JSON.stringify(POLICY_KEYS.map((key) => sortedKeys(policy[key])));
};

/** Whether `path` is a package.json, whose policy {@link policyFindings} reads. */
export const isPolicyFile = (path: string): boolean => POLICY.match(path);

/**
 * Flags each changed package.json whose policy's keys changed, or that does
 * not parse, at its old and new text: its other keys are left to the other
 * rules.
 */
export const policyFindings = (
  contents: readonly ChangedContent[],
): Finding[] =>
  contents
    .filter(({ path }) => isPolicyFile(path))
    .filter(({ after, before }) => {
      const was = policyKeysOf(before);
      const is = policyKeysOf(after);
      return was === undefined || is === undefined || was !== is;
    })
    .map(({ path }) => ({
      path,
      rule: "sensitive-path",
      why: "It changes a package's policy: what it may use, every address it may name, or its layer, which the checks and the engine enforce.",
    }));

/** Flags every changed file, at its old or new path, that CI or the gate is built from. */
export const sensitivePathFindings = (
  files: readonly ChangedFile[],
): Finding[] =>
  files.flatMap((file) =>
    [file.oldPath, file.path]
      .filter((path) => path !== undefined)
      .flatMap((path) =>
        SENSITIVE.filter(({ glob }) => glob.match(path)).map(({ why }) => ({
          path,
          rule: "sensitive-path",
          why,
        })),
      )
      // One finding per file, even when it moved between two sensitive paths.
      .slice(0, 1),
  );
