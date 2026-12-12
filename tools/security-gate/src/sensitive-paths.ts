import { posix } from "node:path";
import type { ChangedContent } from "./changed-content";
import type { ChangedFile } from "./changed-file";
import type { Finding } from "./finding";
import { HOST_EXPOSERS } from "./host-exposers";
import { hasDuplicateKey } from "./json-keys";
import { isUncounted } from "./package-of";
import { readPolicyChange, rootOfManifest } from "./policy-changes";

/**
 * What kind of risk a held path carries, for `approve`'s summary: what a
 * malicious change there could do, and what to look for. Display only; what
 * is held is decided by `SENSITIVE` alone.
 */
export type SensitiveKind =
  | "build-config"
  | "ci"
  | "crux"
  | "enforcement"
  | "host-power"
  | "package"
  | "signing-tools";

export const KINDS: Readonly<
  Record<
    SensitiveKind,
    { readonly title: string; readonly risk: string; readonly check: string }
  >
> = {
  "build-config": {
    check:
      "Each removed or changed line, listed in the risks at the top. Then every new registry, script, wrapper, path alias, environment variable or file filter: what it points at, and whether it runs or fetches anything. Judge each yourself, not by the change's description.",
    risk: "It configures what CI builds, installs or runs, or where an import resolves.",
    title: "Build configuration",
  },
  ci: {
    check:
      "Each removed or changed line, listed in the risks at the top: a check, step or condition taken out. Then new secrets or tokens, new or wider `permissions`, new triggers, Actions not pinned by SHA, new `runs-on`, network calls, writes to GITHUB_ENV or GITHUB_PATH, anything that skips or loosens a check. The lines found below are a start, not all of it.",
    risk: "It runs in CI, which holds secrets, can push and publish, and runs on crux.",
    title: "CI",
  },
  crux: {
    check:
      "Each removed or changed line, listed in the risks at the top: these include the engine's guards and release checks, so does one drop or loosen a check? Then the added lines: new network calls, programs started, files written outside its own temporary directory, or anything left running after it ends.",
    risk: "It runs on crux, whose tree, build cache and later jobs persist, and it includes the engine's guards and release checks, which a weaker version would let a broken or malicious engine pass.",
    title: "Runs on crux",
  },
  enforcement: {
    check:
      "Each removed or changed line, listed in the risks at the top (tests included): does it drop or loosen a check? Then the added code: an early return, a caught and ignored error, or a wider match passes more. The gate's own code is also what `approve` runs on your machine, beside your GPG key and gh login: look for network calls, programs started, and anything that touches your key, your login or what gets signed. Its tests run in CI too: read what they add.",
    risk: "It enforces security: a weaker version lets later malicious code through with no signature. The gate's own code also runs on your machine when you approve, beside your GPG key.",
    title: "Security enforcement",
  },
  "host-power": {
    check:
      "Where each host object (process, fs, Module, the host's globals) goes: any new place it reaches, or any check around it removed.",
    risk: "It holds the host's raw power, which the gate can't trace through it: anything it does or hands on goes unread.",
    title: "Host power",
  },
  package: {
    check:
      "What its policy now lets the package use (its own section, as sentences), and any script, program or import alias it changes. A policy that doesn't read is held whole: read the whole diff.",
    risk: "It changes what a package may use (its policy), what CI runs, or where an import resolves.",
    title: "Package manifest",
  },
  "signing-tools": {
    check:
      "Read all of it: new network calls, new binary caches or keys, and anything that touches your login, token or key.",
    risk: "It runs beside your GPG key or npm login, or decides what `nix run` trusts.",
    title: "Your signing tools",
  },
};

/** Kinds from the most serious, which a path matching several is shown as. */
const SEVERITY: readonly SensitiveKind[] = [
  "signing-tools",
  "enforcement",
  "host-power",
  "ci",
  "crux",
  "build-config",
  "package",
];

/**
 * The most serious kind of risk any of `paths` (a file's old and new path)
 * carries, by every sensitive glob it matches, if any does.
 */
export const sensitiveKindOf = (
  ...paths: readonly string[]
): SensitiveKind | undefined => {
  const kinds = new Set(
    paths.flatMap((path) => [
      ...SENSITIVE.filter(({ glob }) => glob.match(path)).map(
        ({ kind }) => kind,
      ),
      ...(isPolicyFile(path) ? (["package"] as const) : []),
    ]),
  );
  return SEVERITY.find((kind) => kinds.has(kind));
};

const SENSITIVE: readonly {
  readonly glob: Bun.Glob;
  readonly kind: SensitiveKind;
  readonly why: string;
}[] = [
  {
    glob: new Bun.Glob(".github/**"),
    kind: "ci",
    why: "CI runs it with this repository's secrets and on crux.",
  },
  {
    glob: new Bun.Glob(
      "{platform/core/engine/{scripts,tests}/**,{test,tools/testing}/runner/**/*.sh}",
    ),
    kind: "crux",
    why: "The engine's CI job runs it on crux (applying the patch series, the guards and the release checks, and the test runner's shell its checks source), where the tree, its build cache and later jobs' secrets persist.",
  },
  {
    glob: new Bun.Glob("{test/security,tools/security-gate}/**"),
    kind: "enforcement",
    why: "It is the security gate.",
  },
  {
    glob: new Bun.Glob("platform/core/engine/src/**/*.py"),
    kind: "crux",
    why: "A Python file in the engine's tree, which an action runs (or imports beside the script it runs: Python looks in the script's own directory first) on crux at build time, and whose output is compiled into the engine.",
  },
  {
    glob: new Bun.Glob("platform/sdk/core/codegen/generate-engine-layer.ts"),
    kind: "enforcement",
    why: "The gate runs main's copy of it to make the engine's domicile_layer.js and refuses a pull request whose copy differs: a change here decides what the engine runs on every page.",
  },
  {
    glob: new Bun.Glob("platform/sdk/core/src/policy-schema.ts"),
    kind: "enforcement",
    why: "It is the policy schema the security gate parses every package's policy with.",
  },
  {
    glob: new Bun.Glob("platform/core/sandbox/src/builtin-modules.ts"),
    kind: "enforcement",
    why: "It lists which built-in modules the security gate reads as reaching nothing, or the network.",
  },
  {
    glob: new Bun.Glob(
      "platform/{app-runtimes/electron/src/{host-hand-offs,main,utility-process-child,uncaught-errors,module-hooks,electron/process},core/sandbox/src/{host-globals,run-graph,endowments}}.ts",
    ),
    kind: "host-power",
    why: "The only files the gate lets hand host power on (the Electron host's host-hand-offs.ts, the sandbox's host-globals.ts), the only ones it lets import them (main.ts, utility-process-child.ts, run-graph.ts), or one they hand that power to: uncaught-errors.ts gets process, module-hooks.ts node:module, electron/process.ts the members written onto process (its methods run with process as this), run-graph.ts and endowments.ts the host's globals for the compartments. A change here can pass that power on with no policy entry the gate reads.",
  },
  {
    glob: new Bun.Glob(
      "{tsconfig*.json,**/tsconfig*.json,jsconfig*.json,**/jsconfig*.json}",
    ),
    kind: "build-config",
    why: "Bun resolves imports by its `paths` and `baseUrl`, and by those of the file it `extends`: an alias there can name a hand-off of host power (HOST_EXPOSERS) by a name the gate's import rule doesn't know.",
  },
  {
    glob: new Bun.Glob("tools/auth/**"),
    kind: "signing-tools",
    why: "approve runs it beside your GPG key, and the npm tools with your npm login.",
  },
  {
    glob: new Bun.Glob(
      "{turbo.json,**/turbo.json,turbo.jsonc,**/turbo.jsonc,bunfig.toml,**/bunfig.toml,renovate.json,.gitattributes,**/.gitattributes,.gitmodules,**/.npmrc,.env*,**/.env*}",
    ),
    kind: "build-config",
    why: "It configures what CI runs, installs or updates. An .env file can point bun install at another registry.",
  },
  {
    // The flake also names the binary caches and their keys, and its
    // nixpkgs overlay builds the bun `approve` runs.
    glob: new Bun.Glob("{flake.nix,distro/nix/bun.nix,tools/npm-claim/**}"),
    kind: "signing-tools",
    why: "It builds or is a tool you run with your GPG key or npm login (`approve`, `npm-claim`, `npm-trust-env`), or names whose binaries `nix run` trusts.",
  },
  {
    glob: new Bun.Glob(
      "{distro/nix/engine.nix,platform/core/engine/engine-pin.nix}",
    ),
    kind: "build-config",
    why: "It picks and unpacks the engine `stable` and the packages ship. They check only that engine-official.nix names engine-release.yml's release of this tree's series (engine-official-pinned.sh), so a change here could ship another tarball, such as a checked engine built beside unsigned code.",
  },
  {
    glob: new Bun.Glob("{.cargo/**,**/.cargo/**}"),
    kind: "build-config",
    why: "Cargo reads it when CI builds on crux: a rustc-wrapper, linker, runner or [env] there runs or steers any program.",
  },
];

// A package's policy is the `policy` key of its package.json.
const POLICY = new Bun.Glob("{package.json,**/package.json}");

/** Whether `path` is a package.json, whose policy {@link policyFindings} reads. */
export const isPolicyFile = (path: string): boolean => POLICY.match(path);

/**
 * Keys of any package.json that choose what runs: `scripts`, which turbo runs
 * as tasks across the workspace graph (the shell guard builds ~40 workspaces
 * on crux), and `bin` and `directories`, which put a workspace's programs on
 * the `PATH` of every script that depends on it, ahead of the system's
 * (`mktemp` in a check, say).
 */
const HELD_KEYS = ["scripts", "bin", "directories"] as const;

/**
 * More keys held in the engine's package.json: the packages whose programs
 * its dependencies put on `test:engine`'s `PATH`.
 */
const HELD_KEYS_OF: ReadonlyMap<string, readonly string[]> = new Map([
  [
    "platform/core/engine/package.json",
    [
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
    ],
  ],
]);

/**
 * The value of each of `keys` in package.json `text`, as text to compare.
 * Text that isn't strict JSON, or that has a key twice in one object (bun
 * reads the first, `JSON.parse` the last), reads as its own text, so any
 * change to it differs.
 */
const heldOf = (text: string | undefined, keys: readonly string[]): string => {
  if (text === undefined) {
    // No file has none of them: a new package without them adds nothing.
    return JSON.stringify(keys.map(() => null));
  }
  try {
    if (hasDuplicateKey(text)) {
      return text;
    }
    const json = JSON.parse(text);
    return JSON.stringify(keys.map((key) => json?.[key] ?? null));
  } catch {
    return text;
  }
};

/**
 * Keys of any package.json that alias an import: `imports` (`#h`, which may
 * name any package's file), and the entry points and `exports`, which may
 * name a hand-off of host power (HOST_EXPOSERS) under another path, also
 * from a package.json in a folder no workspace lists (`import "./h"`). The
 * gate's import rule knows a hand-off only by its own file name.
 */
const ALIAS_KEYS = ["browser", "exports", "imports", "main", "module"] as const;

/** The hand-offs' file names, without extensions, in lower case. */
const HAND_OFF_NAMES: ReadonlySet<string> = new Set(
  [...HOST_EXPOSERS].map(
    (path) => (path.split("/").at(-1) ?? "").split(".")[0]?.toLowerCase() ?? "",
  ),
);

/**
 * A plain file in the package.json's own folder or below: `./`, then
 * segments of letters, digits, `_`, `-` and `.` that don't start with `.`
 * (so no `..`), and a code, JSON or CSS extension. No `*`, `%`, `?`, `#`,
 * `\\` or folder.
 */
const PLAIN_TARGET =
  /^\.\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.(?:[cm]?[jt]sx?|json|css)$/u;

/**
 * A target, of the package.json in `folder`, that can't name a hand-off or
 * hide host power: a plain file not named as one, in any case, not under a
 * `node_modules` (another package, by bun's links), and not a file whose
 * uses the gate doesn't count (`isUncounted`: tests, fixtures, examples, the
 * website), which shipped code would then reach by the export's name.
 */
const isPlainTarget = (folder: string, target: unknown): boolean =>
  typeof target === "string" &&
  PLAIN_TARGET.test(target) &&
  !target
    .split("/")
    .some((segment) => segment.toLowerCase() === "node_modules") &&
  !isUncounted(posix.join(folder, target)) &&
  !HAND_OFF_NAMES.has(
    (target.split("/").at(-1) ?? "").split(".")[0]?.toLowerCase() ?? "",
  );

/**
 * Whether every target in an `exports` value is plain: a string, or arrays
 * and condition objects of them, or `null` (which only blocks a path).
 */
const plainTargets = (folder: string, value: unknown): boolean =>
  value === null ||
  isPlainTarget(folder, value) ||
  (Array.isArray(value) && value.every((item) => plainTargets(folder, item))) ||
  (typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value as object).every((item) => plainTargets(folder, item)));

/**
 * Whether a change to the alias keys leaves `exports`, `main` and `module`
 * pointing only at plain files of the package.json at `path` (see
 * `isPlainTarget`): every target after the change, not only the changed
 * ones, since a removal can make an old target the one used (`main` once
 * `exports` goes). None of those can name a hand-off by another path. Any
 * change to `browser` or `imports`, which may name another package, is not
 * plain.
 */
const plainAliasChange = (
  path: string,
  before: string,
  after: string,
): boolean => {
  const folder = posix.dirname(path);
  const was = JSON.parse(before) ?? {};
  const now = JSON.parse(after) ?? {};
  const same = (key: string) =>
    JSON.stringify(was[key] ?? null) === JSON.stringify(now[key] ?? null);
  return (
    same("browser") &&
    same("imports") &&
    ["exports", "main", "module"].every(
      (key) => now[key] === undefined || plainTargets(folder, now[key]),
    )
  );
};

/**
 * Flags a change to how a package.json aliases an import: its `ALIAS_KEYS`,
 * unless it only points exports or entry points at plain files of its own
 * (`plainAliasChange`). One that doesn't read is held already, for what it
 * runs.
 */
const aliasFindings = (contents: readonly ChangedContent[]): Finding[] =>
  contents
    .filter(({ path }) => isPolicyFile(path))
    .flatMap(({ after, before, path }) => {
      const reads = (text: string | undefined) => heldOf(text, []) === "[]";
      return !reads(before) ||
        !reads(after) ||
        heldOf(before, ALIAS_KEYS) === heldOf(after, ALIAS_KEYS) ||
        plainAliasChange(path, before ?? "{}", after ?? "{}")
        ? []
        : [
            {
              path,
              rule: "sensitive-path",
              subject: JSON.stringify(ALIAS_KEYS),
              why: "It changes what an import resolves to, which can name a hand-off of host power by a path the gate's import rule doesn't know.",
            },
          ];
    });

/**
 * Flags a change to what a package.json runs: its `HELD_KEYS`, and for the
 * engine's, its scripts and dependencies. A package.json that doesn't read as
 * strict JSON with each key once is held on any change.
 */
const scriptsFindings = (contents: readonly ChangedContent[]): Finding[] =>
  contents
    .filter(({ path }) => isPolicyFile(path))
    .flatMap(({ after, before, path }) => {
      const keys = [...HELD_KEYS, ...(HELD_KEYS_OF.get(path) ?? [])];
      return heldOf(before, keys) === heldOf(after, keys)
        ? []
        : [
            {
              path,
              rule: "sensitive-path",
              subject: JSON.stringify(keys),
              why: "It changes what CI runs on crux: a package's scripts or programs on the PATH, or the engine's dependencies (or it has a key twice, which bun and the gate read differently).",
            },
          ];
    });

/**
 * Flags each changed package.json that changes what it runs or how an import
 * resolves, or whose policy grants something new: an entry added, or one
 * whose terms or why changed. An entry only removed narrows what the package
 * may do, so it goes through. Its other keys are left to the other rules, and
 * its layout keys are no security matter. One whose policy doesn't read is
 * held whole.
 */
export const policyFindings = (
  contents: readonly ChangedContent[],
): Finding[] => [
  ...scriptsFindings(contents),
  ...aliasFindings(contents),
  ...grantFindings(contents),
];

/** Flags each changed package.json whose policy grants something new. */
const grantFindings = (contents: readonly ChangedContent[]): Finding[] =>
  contents
    .filter(({ path }) => isPolicyFile(path))
    .flatMap((content): Finding[] => {
      const read = readPolicyChange(rootOfManifest(content.path), content, []);
      if ("error" in read) {
        return [
          {
            path: content.path,
            rule: "sensitive-path",
            why: "Its policy doesn't read, so the gate can't tell what it grants.",
          },
        ];
      }
      // What each grant says, without where it's used or what to check, so an
      // approval of it outlasts edits to the code and to the rest of the file.
      const grants = read.changes
        // A removal or a narrowing grants nothing new.
        .filter(({ narrows, op }) => op !== "removed" && narrows !== true)
        .map(({ entry, key, op, title, was, why }) => ({
          entry,
          key,
          op,
          title,
          was,
          why,
        }));
      return grants.length === 0
        ? []
        : [
            {
              path: content.path,
              rule: "sensitive-path",
              subject: JSON.stringify(grants),
              why: "It lets a package use, name or hold something new, which the checks and the engine enforce.",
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
