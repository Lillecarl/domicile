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
        "{turbo.json,bunfig.toml,renovate.json,.gitattributes,.gitmodules,**/.npmrc}",
      ),
      why: "It configures what CI runs, installs or updates.",
    },
    ...GENERATED.map(({ check }) => ({
      glob: new Bun.Glob(check),
      why: "It proves a generated file, which the gate does not read, is what its source generates.",
    })),
  ];

/**
 * The keys of a package's policy that grant what a package may do: what it may
 * use, the addresses it may name and the unreadable files it may hold. The
 * gate holds only what could be a security problem, so its layer, layer
 * exceptions and cluster reasons, which only say how code is laid out, change
 * freely.
 */
const POLICY_KEYS = ["capabilities", "endpoints", "files"] as const;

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
    .flatMap(({ after, before, path }) => {
      const was = policyKeysOf(before);
      const is = policyKeysOf(after);
      if (was !== undefined && is !== undefined && was === is) {
        return [];
      }
      // The policy keys, so an approval of them outlasts edits to the rest of
      // the file; the whole file when either side does not parse.
      return [
        {
          path,
          ...(was === undefined || is === undefined
            ? {}
            : { subject: JSON.stringify([was, is]) }),
          rule: "sensitive-path",
          why: "It changes what a package may use, the addresses it may name or the unreadable files it may hold, which the checks and the engine enforce.",
        },
      ];
    });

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
