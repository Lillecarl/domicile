import { posix } from "node:path";
import type { AddedLine } from "./added-line";
import type { ChangedContent } from "./changed-content";
import type { ChangedFile } from "./changed-file";
import type { Finding } from "./finding";
import { HOST_EXPOSERS } from "./host-exposers";
import { hasDuplicateKey } from "./json-keys";
import { isUncounted } from "./package-of";
import { readPolicyChange, rootOfManifest } from "./policy-changes";
import { CPP, RUST, SCRIPT } from "./use";

/**
 * What a held path's code may do, as `approve` names it. Display only; what is
 * held is decided by `SENSITIVE` alone.
 */
export type SensitiveKind =
  | "build-config"
  | "ci"
  | "crux"
  | "enforcement"
  | "engine-checks"
  | "host-power"
  | "package"
  | "packaging"
  | "pipelines"
  | "signing-tools";

/** What each kind's code may do. */
export const KINDS: Readonly<Record<SensitiveKind, string>> = {
  "build-config": "Change what builds install and run",
  ci: "Run in CI",
  crux: "Run on crux",
  enforcement: "Change the security gate",
  "engine-checks": "Decide which pages and programs may use the desktop",
  "host-power": "Full access to the computer",
  package: "Change what a package runs or what an import loads",
  packaging: "Change the packages people install",
  pipelines: "Run GStreamer pipelines",
  "signing-tools": "Run beside your signing key and npm login",
};

/** Kinds from the most serious, which a path matching several is shown as. */
const SEVERITY: readonly SensitiveKind[] = [
  "signing-tools",
  "enforcement",
  "host-power",
  "engine-checks",
  "ci",
  "crux",
  "packaging",
  "build-config",
  "pipelines",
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
      ...sensitiveAt(path).map(({ kind }) => kind),
      ...(isPolicyFile(path) ? (["package"] as const) : []),
    ]),
  );
  return SEVERITY.find((kind) => kinds.has(kind));
};

/** The engine's tree, which `build/apply.sh` copies over Chromium's. */
const ENGINE_TREE = "platform/core/engine/src/";

/**
 * Where in its tree the engine's own files are: in no directory whose name a
 * system header's path starts with, nor any where Chromium keeps assembly.
 */
const ENGINE_OWN =
  /^platform\/core\/engine\/src\/(?:build\/args|cc\/domicile|chrome\/browser|components|content|electron|ipc\/domicile|third_party\/(?:blink|rust)|ui)\//u;

/**
 * A file in the engine's tree that a reader here parses, or an interface
 * definition or notice that no build step runs or compiles as it stands. A
 * Rust, GN or script file only by its reader's exact name, since one in
 * another case still builds (`include!("x.RS")`) unread. Under `build/args/`
 * only a GN file, as `import()` reads any name there as GN.
 */
const engineRead = (path: string): boolean =>
  /\.gni?$/u.test(path) ||
  (!path.startsWith(`${ENGINE_TREE}build/args/`) &&
    (CPP.test(path) ||
      RUST.test(path) ||
      SCRIPT.test(path) ||
      /\.(?:idl|mojom|md)$|\/(?:README\.chromium|LICENSE)$/u.test(path)));

const SENSITIVE: readonly {
  readonly glob: { readonly match: (path: string) => boolean };
  readonly kind: SensitiveKind;
  /** Paths under `glob` it doesn't hold. */
  readonly unless?: Bun.Glob;
  readonly why: string;
}[] = [
  {
    glob: new Bun.Glob(".github/**"),
    kind: "ci",
    why: "CI runs it with this repository's secrets and on crux.",
  },
  {
    glob: new Bun.Glob(
      "{platform/core/engine/{build,node,deps,crates}/**,{test,tools/testing}/runner/**/*.sh}",
    ),
    kind: "crux",
    why: "Crux's trusted runners, which run as you beside the trees main releases from, run it (applying the patch series), or build what it names (Node's revision and patches, patches to Chromium's deps such as WebRTC, the crates vendored in), none of which the gate reads; or the release job runs it with the builds token (pinning the release); or it is the test runner's shell, which CI's checks source.",
  },
  {
    glob: new Bun.Glob("{test/security,tools/security-gate}/**"),
    kind: "enforcement",
    // Its Markdown: nothing runs or reads it but a test that it lists the
    // rules, and its edits beside a held hunk voided signatures.
    unless: new Bun.Glob("**/*.md"),
    why: "It is the security gate.",
  },
  {
    glob: {
      match: (path) => path.startsWith(ENGINE_TREE) && !ENGINE_OWN.test(path),
    },
    kind: "build-config",
    why: "A file in the engine's tree outside the directories the engine adds to, so one that would replace Chromium's own, or stand in for a system header (`bits/socket.h`, `stdlib.h`, `net/if.h`), which Chromium's build looks for in its own tree first: for anything libc's defines (`AF_UNIX`), or a header an assembly file includes, whose instructions no reader reads.",
  },
  {
    glob: new Bun.Glob("platform/core/engine/src/**/*.py"),
    kind: "crux",
    why: "A Python file in the engine's tree, which an action runs (or imports beside the script it runs: Python looks in the script's own directory first) on crux at build time, and whose output is compiled into the engine.",
  },
  {
    glob: {
      match: (path) => path.startsWith(ENGINE_TREE) && !engineRead(path),
    },
    kind: "crux",
    why: "A file in the engine's tree that no reader here parses, which a Chromium tool reads (a generator's template or data, a grit or siso file, a module map), or the compiler, assembler or linker (assembly, an object file, a linker script, an include file): it can run code at build time or land in the engine.",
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
    glob: new Bun.Glob("platform/media/recorder/src/**"),
    kind: "pipelines",
    why: "The screen recorder's code, which runs a GStreamer pipeline from a description it builds (its policy's `native` grant): an element named there or in what feeds it loads its plugin, which can reach the network or files with no use the gate reads.",
  },
  {
    glob: new Bun.Glob("platform/core/sandbox/src/builtin-modules.ts"),
    kind: "enforcement",
    why: "It lists which built-in modules the security gate reads as reaching nothing, or the network.",
  },
  {
    glob: new Bun.Glob(
      "platform/{app-runtimes/electron/src/{host-hand-offs,host-node-args,main,utility-process-child,uncaught-errors,electron/process},core/sandbox/src/{host-globals,run-graph,endowments}}.ts",
    ),
    kind: "host-power",
    why: "The only files the gate lets hand host power on (the Electron host's host-hand-offs.ts, the sandbox's host-globals.ts), the only ones it lets import them (main.ts, utility-process-child.ts, run-graph.ts), or one they hand that power to: uncaught-errors.ts gets process, electron/process.ts the members written onto process (its methods run with process as this), run-graph.ts and endowments.ts the host's globals for the compartments; host-node-args.ts decides what the host's children and the app's forks start as (the engine's program is Node only with ELECTRON_RUN_AS_NODE, else the browser, reading their arguments as its switches) and that they get the sandbox's loader. A change here can pass that power on with no policy entry the gate reads.",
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
    glob: new Bun.Glob("{distro/electron-host,distro/builder}"),
    kind: "build-config",
    why: "It starts the Electron host (on the engine's program, run as Node) or the builder with the sandbox's loader: a change here could run them on another binary or unsandboxed.",
  },
  {
    glob: new Bun.Glob("distro/**"),
    kind: "packaging",
    // workspace.nix is held but for its hashes: see `workspaceNixFindings`.
    unless: new Bun.Glob(
      "distro/{**/*.{md,svg},tests/**,package.json,nix/workspace.nix}",
    ),
    why: "It builds, signs, uploads or installs Domicile's packages, or ships in them, and no reader here parses it: the release job runs it with the signing and upload keys, package managers run install scripts as root, and desktops run what its .desktop, .service and Nix module files start.",
  },
  {
    glob: new Bun.Glob(
      "platform/agents/relay/{Dockerfile,Dockerfile.dockerignore,fly.toml,package.nix}",
    ),
    kind: "packaging",
    why: "It builds the relay that connects web agents to people's desktops, or says how it's served, and no reader here parses it.",
  },
  {
    glob: new Bun.Glob(
      `platform/core/engine/src/{${[
        "chrome/browser/domicile/domicile_{agent_devtools,command_socket,electron_certificates,electron_page,electron_socket,permissions,shell_fetch}",
        "components/domicile/browser/{browser_page_throttle,browser_pages,given_captures,shell_dev_server,shell_fetch,shell_origin,shell_url_loader_factory,site_permissions,web_view_url}",
        "components/domicile/common/electron_schemes",
        "content/browser/domicile/domicile_frame_sink_broker",
      ].join(",")}}.{cc,h}`,
    ),
    kind: "engine-checks",
    why: "It decides which pages and programs may use the desktop's power, and no reader can tell whether a check there still holds.",
  },
  {
    glob: new Bun.Glob("platform/core/launch/completions/**"),
    kind: "packaging",
    why: "People's shells run it on Tab, and no reader here parses it.",
  },
  {
    glob: new Bun.Glob(
      "{tools/dev-shell/bin/**,.claude/**,**/.claude/**,.mcp.json,**/.mcp.json,.{vscode,idea,zed,devcontainer,husky}/**}",
    ),
    kind: "signing-tools",
    why: "The dev shell, an editor or an agent runs it on your machine once you open the checkout: a hook, a task or a server it starts runs as you.",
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

/** Whether {@link heldOf} reads `text` by its keys, not as its own text. */
const reads = (text: string | undefined): boolean => heldOf(text, []) === "[]";

/**
 * What changes in `keys` between two package.json texts, for a signature to
 * cover: each entry that differs, before and after, so main changing another
 * leaves it. An object is compared by member, but not an `exports` of
 * conditions, where order picks one. Text that doesn't read is covered whole.
 */
const heldChange = (
  before: string | undefined,
  after: string | undefined,
  keys: readonly string[],
): string => {
  if (!reads(before) || !reads(after)) {
    return JSON.stringify([before ?? null, after ?? null]);
  }
  const was = JSON.parse(before ?? "{}") ?? {};
  const now = JSON.parse(after ?? "{}") ?? {};
  return JSON.stringify(
    keys.flatMap((key) => {
      const [old, fresh] = [was[key] ?? null, now[key] ?? null];
      if (JSON.stringify(old) === JSON.stringify(fresh)) {
        return [];
      }
      const members =
        byMember(key, old) && byMember(key, fresh)
          ? [...new Set([...Object.keys(old), ...Object.keys(fresh)])]
              .sort()
              .filter(
                (member) =>
                  JSON.stringify(own(old, member)) !==
                  JSON.stringify(own(fresh, member)),
              )
          : [];
      return members.length === 0
        ? [[key, old, fresh]]
        : members.map((member) => [
            key,
            member,
            own(old, member),
            own(fresh, member),
          ]);
    }),
  );
};

/** `object`'s own `member`, in a list to tell none from `null`. */
const own = (object: Record<string, unknown>, member: string): unknown[] =>
  Object.hasOwn(object, member) ? [object[member]] : [];

/** Whether `key`'s `value` is an object whose members' order changes nothing. */
const byMember = (
  key: string,
  value: unknown,
): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  (key !== "exports" ||
    Object.keys(value).every((member) => member.startsWith(".")));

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
      return !reads(after) ||
        heldOf(before, ALIAS_KEYS) === heldOf(after, ALIAS_KEYS) ||
        (reads(before) && plainAliasChange(path, before ?? "{}", after ?? "{}"))
        ? []
        : [
            {
              path,
              rule: "sensitive-path",
              subject: heldChange(before, after, ALIAS_KEYS),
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
              subject: heldChange(before, after, keys),
              why: "It changes what CI runs on crux: a package's scripts or programs on the PATH, or the engine's dependencies (or it has a key twice, which bun and the gate read differently).",
            },
          ];
    });

/** Whether a package.json's `text` reads, as a missing one does. */
const readsAsJson = (text: string | undefined): boolean =>
  heldOf(text, []) === "[]";

/**
 * What a package.json `text` lists in `domicile.origins`: each entry as text.
 * Anything but a list is one entry, and so is a `domicile` that is itself a
 * list, which the launcher reads as its fields in order.
 */
const originsOf = (text: string | undefined): string[] => {
  const [domicile] = JSON.parse(heldOf(text, ["domicile"]));
  const origins =
    (Array.isArray(domicile) ? domicile : domicile?.origins) ?? [];
  return (Array.isArray(origins) ? origins : [origins]).map((origin) =>
    JSON.stringify(origin),
  );
};

/**
 * Flags a package.json that names a new origin in `domicile.origins`, which
 * the page of a shell built from it may then load from and send to. One only
 * removed narrows that. One that doesn't read is held already, for what it
 * runs. `contents` must be read at each file's own path before the change:
 * a test's package.json moved to a shell names its origins anew.
 */
export const originsFindings = (
  contents: readonly ChangedContent[],
): Finding[] =>
  contents
    .filter(({ after, path }) => isPolicyFile(path) && readsAsJson(after))
    .flatMap(({ after, before, path }) => {
      const was = new Set(readsAsJson(before) ? originsOf(before) : []);
      const added = originsOf(after).filter((origin) => !was.has(origin));
      return added.length === 0
        ? []
        : [
            {
              path,
              rule: "sensitive-path",
              subject: JSON.stringify({ origins: added.toSorted() }),
              why: `It lets a shell's page load from and send to ${added.join(", ")}, which the engine otherwise refuses.`,
            },
          ];
    });

/**
 * Flags each changed package.json that changes what it runs or how an import
 * resolves, or whose policy grants something new: an entry added, or one
 * whose terms changed. An entry only removed narrows what the package may do,
 * and one whose why alone is reworded changes nothing it may do, so both go
 * through. Its other keys are left to the other rules, and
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

/** What `nix build` reads the workspace's dependencies by. */
export const WORKSPACE_NIX = "distro/nix/workspace.nix";

/** The hash of what a build fetched: nix refuses anything else there. */
const OUTPUT_HASH = /^( *outputHash = ")sha256-[A-Za-z0-9+/]{43}=(";)$/gmu;

/**
 * Flags a change to {@link WORKSPACE_NIX} other than to its hashes, which
 * most changes to a package.json or the lockfile refresh.
 */
export const workspaceNixFindings = (
  contents: readonly ChangedContent[],
): Finding[] =>
  contents.flatMap(({ after, before, path }) => {
    const unhashed = (text: string | undefined) =>
      text?.replaceAll(OUTPUT_HASH, "$1$2");
    return path === WORKSPACE_NIX && unhashed(before) === unhashed(after)
      ? []
      : [
          {
            path,
            rule: "sensitive-path",
            why: "It says how packages fetch and build the workspace, beyond its hashes.",
          },
        ];
  });

/** `OPENING_SWITCHES`, as Chromium's constants name them, after the `k`. */
const SWITCH_CONSTANTS = [
  String.raw`NoSandbox`,
  String.raw`NoZygote\w*`,
  String.raw`Disable\w*Sandbox`,
  String.raw`SingleProcess`,
  String.raw`InProcessGPU`,
  String.raw`RemoteDebugging\w*`,
  String.raw`RemoteAllowOrigins`,
  String.raw`LoadExtension`,
  String.raw`DisableExtensionsExcept`,
  String.raw`DisableWebSecurity`,
  String.raw`IgnoreCertificateErrors\w*`,
  String.raw`AllowInsecureLocalhost`,
  String.raw`SSLKeyLogFile`,
  String.raw`HostResolverRules`,
  String.raw`HostRules`,
  String.raw`Proxy(?:Server|PacUrl)`,
  String.raw`AllowFileAccess\w*`,
  String.raw`AllowRunningInsecureContent`,
  String.raw`DisableSiteIsolation\w*`,
  String.raw`JavaScriptFlags`,
  String.raw`UnsafelyTreatInsecure\w*`,
  String.raw`UseFakeUIForMediaStream`,
  String.raw`BrowserSubprocessPath`,
  String.raw`EnableBlink(?:Test)?Features`,
];

/** `OPENING_SWITCHES`, as a command line spells them. */
const SWITCH_NAMES = [
  String.raw`no-sandbox`,
  String.raw`no-zygote[a-z-]*`,
  String.raw`disable-[a-z-]*sandbox`,
  String.raw`single-process`,
  String.raw`in-process-gpu`,
  String.raw`remote-debugging-[a-z-]+`,
  String.raw`remote-allow-origins`,
  String.raw`load-extension`,
  String.raw`disable-extensions-except`,
  String.raw`disable-web-security`,
  String.raw`ignore-certificate-errors[a-z-]*`,
  String.raw`allow-insecure-localhost`,
  String.raw`ssl-key-log-file`,
  String.raw`host-(?:resolver-)?rules`,
  String.raw`proxy-(?:server|pac-url)`,
  String.raw`allow-file-access[a-z-]*`,
  String.raw`allow-running-insecure-content`,
  String.raw`disable-site-isolation[a-z-]*`,
  String.raw`js-flags`,
  String.raw`unsafely-treat-insecure[a-z-]*`,
  String.raw`use-fake-ui-for-media-stream`,
  String.raw`browser-subprocess-path`,
  String.raw`enable-blink-(?:test-)?features`,
];

/**
 * Chromium's switches that turn a protection off (the sandbox, the same
 * origin policy, certificate checks), let another program drive the browser,
 * load an extension or send its traffic elsewhere: by constant or by text.
 */
const OPENING_SWITCHES = new RegExp(
  [
    String.raw`\bk(?:${SWITCH_CONSTANTS.join("|")})\b`,
    String.raw`["'\s](?:--)?(?:${SWITCH_NAMES.join("|")})(?=["'=\s])`,
    String.raw`\b(?:IsolateOrigins|site-per-process)\b`,
  ].join("|"),
  "gu",
);

/**
 * Chromium's calls that run a script in a page or send one to an address: no
 * reader follows the text they are given, which may carry what the user sees
 * out, or run as the page.
 */
const PAGE_DRIVERS =
  /\b(?:ExecuteJavaScript\w*|(?:Request)?ExecuteScript\w*|JavaScriptExecuteRequest\w*|RequestExecuteV8Function|ExecuteMethod\w*|RunScriptAndReturnValue|ClassicScript|ScriptCompiler|Script::Compile|LoadJavaScriptURL|DispatchProtocolMessage|LoadURL\w*|LoadDataWithBaseURL\w*|LoadPostCommitErrorPage|OpenURL\w*|OpenExternal|NavigateToURL\w*|NavigateParams|StartNavigation|FrameLoadRequest|CreateNavigationEntry|AddSelectedTabWithURL|AddTabAt|ShowSingletonTab\w*|setHref|Navigate(?=\s*\())\b|::Navigate\b|location\(\)->(?:assign|replace)\b|->open\s*\(\s*isolate\b/gu;

/**
 * Chromium's own ways to the network that need no include the C++ reader
 * counts, and those of the libraries built into it: a picture or file
 * downloaded, the browser's own loader, WebRTC's, BoringSSL's, libuv's and
 * the C library's sockets.
 */
const REACHERS =
  /\b(?:DownloadImage\w*|DownloadUrl\w*|shared_url_loader_factory|(?:Get|Create)(?:Shared)?URLLoaderFactory\w*|SharedURLLoaderFactory::Create|ResolveHost|[Ss]ystem_?[Nn]etwork_?[Cc]ontext_?[Mm]anager|SimpleURLLoader|Create(?:Modular)?PeerConnection\w*|BIO_(?:s|new)_(?:connect|socket|accept|datagram|dgram)|BIO_set_conn\w*|uv_(?:tcp|udp|getaddrinfo|getnameinfo|pipe|spawn|dlopen)\w*|clnt\w*_create\w*|ProxyConfig\w*|kProxy)\b/gu;

/**
 * Calls to a D-Bus service, systemd's among them, which starts any program
 * it is told to; a file or folder opened in whatever program takes it; an
 * extension installed; and memory made executable.
 */
const STARTERS_ELSEWHERE =
  /\b(?:MethodCall|dbus_message_new_method_call|sd_bus_(?:call|message_new_method_call)\w*|g_dbus_(?:connection_call|connection_send|proxy_call|message_new_method_call)\w*|g_spawn\w*|OpenItem|OpenFileInFolder|AddExtension(?=\s*\()(?!\s*\(\s*")|InstallExtension\w*|CrxInstaller|UnpackedInstaller|(?:pkey_)?mprotect|ptrace|process_vm_\w+|PROT_EXEC|kRead(?:Write)?Execute\w*)\b/gu;

/** Ways to write a file: one the session runs at its start runs any program. */
const FILE_WRITERS =
  /\b(?:WriteFile\w*|AppendToFile|CopyFile\w*|CopyDirectory\w*|ReplaceFile\w*|CreateSymbolicLink|ImportantFileWriter|JSONFileValueSerializer|FLAG_(?:WRITE|CREATE|APPEND|OPEN_TRUNCATED)\w*|O_(?:CREAT|WRONLY|RDWR)|OpenFile|base::Move|copy_file|fopen(?:64)?|freopen|creat|(?:basic_|w)?o?fstream|mkstemp\w*)\b|(?<![\w.>])(?:(?:rename(?:at2?)?|linkat|symlink(?:at)?)(?=\s*\()|link(?=\((?:\s*$|.{0,200},)))/gu;

/**
 * A page's request granted, and the sites' cookies and saved passwords read:
 * what the user is asked for, or trusts the browser to keep.
 */
const USERS_OWN =
  /\b(?:PermissionStatus::GRANTED|(?<!\bcase\s{1,8}|[=!]=\s{0,8})CONTENT_SETTING_ALLOW|GetCookieManager\w*|CookieManager|GetAllCookies|GetCookieList\w*|\w*PasswordStore\w*|OSCrypt\w*)\b/gu;

/**
 * A switch or argument whose text its line doesn't show: anything but a
 * literal or a constant (`switches::kLang`).
 */
const BUILT_SWITCHES =
  /\bAppend(?:Switch|Arg)\w*\((?!\s*(?:(?:\w+::)*k[A-Z]\w*|"[^"]*")\s*(?:[,)]|$))/gu;

/** A line that only declares a type or includes a file: it uses neither. */
const NAMES_ONLY = /^\+?\s*(?:#\s*include\b|(?:class|struct)\s+[\w:]+;\s*$)/u;

const ENGINE_LINES: readonly {
  readonly names: RegExp;
  readonly why: string;
}[] = [
  {
    names: OPENING_SWITCHES,
    why: "turns off one of Chromium's protections, or lets another program or place drive the browser",
  },
  {
    names: PAGE_DRIVERS,
    why: "runs a script in a page or opens an address, and no reader sees which",
  },
  {
    names: REACHERS,
    why: "reaches the network by a way no policy lists",
  },
  {
    names: STARTERS_ELSEWHERE,
    why: "asks another program or an extension to act, or makes memory runnable, and no reader sees what it is told",
  },
  {
    names: FILE_WRITERS,
    why: "writes a file, which may be one the session runs",
  },
  {
    names: USERS_OWN,
    why: "grants a page what the user is asked for, or reads their cookies or passwords",
  },
  {
    names: BUILT_SWITCHES,
    why: "adds a switch whose name the line doesn't show",
  },
];

/**
 * Flags each file of the engine's code whose added lines name one of
 * {@link ENGINE_LINES}, in its tree or in a patch: once a file, and with no
 * subject, so an approval covers the file's whole change and not just the
 * names in it.
 */
export const engineLineFindings = (added: readonly AddedLine[]): Finding[] => {
  const named = new Map<string, Map<string, Set<string>>>();
  for (const [index, { line, path }] of added.entries()) {
    const isPatch = /^platform\/core\/engine\/patches\/.*\.patch$/u.test(path);
    if (
      (isPatch ? line.startsWith("+") : path.startsWith(ENGINE_TREE)) &&
      // A comment counts too: a line can't tell whether it is in one.
      !isUncounted(path) &&
      !NAMES_ONLY.test(line)
    ) {
      // A call's first argument is on the next line when it was wrapped.
      const next = added[index + 1];
      const whole =
        line.trimEnd().endsWith("(") && next?.path === path
          ? `${line} ${next.line.replace(isPatch ? /^\+/u : "", "")}`
          : line;
      // `"remote-" "debugging-port"` is one string to the compiler.
      const code = whole.replaceAll(/"\s*"/gu, "");
      for (const { names, why } of ENGINE_LINES) {
        for (const [name] of code.matchAll(names)) {
          const whys = named.get(path) ?? new Map<string, Set<string>>();
          named.set(path, whys);
          whys.set(
            why,
            (whys.get(why) ?? new Set()).add(name.replace(/^["'\s]+/u, "")),
          );
        }
      }
    }
  }
  return [...named].map(([path, whys]) => ({
    path,
    rule: "sensitive-path",
    why: [...whys]
      .map(
        ([why, names]) => `It names ${[...names].sort().join(", ")}: ${why}.`,
      )
      .join(" "),
  }));
};

/** An interface definition in the engine's tree. */
export const ENGINE_INTERFACES = new Bun.Glob(
  "platform/core/engine/src/**/*.{idl,mojom}",
);

/**
 * The attributes that say which pages reach an interface (Blink generates its
 * checks from them), or which sandbox a service's process gets.
 */
const EXPOSURE =
  /\b(?:Exposed|SecureContext|RuntimeEnabled|CrossOrigin\w*|IsolatedContext|InjectionMitigated|Global|TargetOfExposed|RuntimeFeature|ContextEnabled|CheckSecurity|ServiceSandbox|RequireContext|AllowedContext|EnableIf\w*)\b(?:\s*=\s*(?:\([^)]*\)|[\w.]+))?/gu;

/**
 * Flags an interface definition in the engine's tree whose attributes that
 * say who reaches it change. No reader reads the rest of one: what implements
 * it is C++, which one does.
 */
export const exposureFindings = (
  contents: readonly ChangedContent[],
): Finding[] =>
  contents.flatMap(({ after, before, path }) => {
    // Each such attribute with the head of what it's on (`interface Host`),
    // so one moved to another member differs.
    const exposures = (text: string) =>
      JSON.stringify(
        [
          ...text
            .replaceAll(/\/\/.*|\/\*[\s\S]*?\*\//gu, " ")
            .matchAll(/\[([^\]]*)\]([^[;{(]*)/gu),
        ].flatMap(([, attributes = "", head = ""]) =>
          (attributes.match(EXPOSURE) ?? []).map((attribute) => [
            attribute.replaceAll(/\s+/gu, ""),
            head.trim().replaceAll(/\s+/gu, " "),
          ]),
        ),
      );
    const now = exposures(after ?? "");
    return after === undefined || exposures(before ?? "") === now
      ? []
      : [
          {
            path,
            rule: "sensitive-path",
            subject: now,
            why: "It changes which pages reach an engine interface, or which sandbox a service runs in.",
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
        sensitiveAt(path)
          .map(({ why }) => ({
            path,
            rule: "sensitive-path",
            why,
          }))
          // One finding a path. A file moved between two sensitive paths has
          // one at each, so a signature covers what lands at the new one.
          .slice(0, 1),
      ),
  );

/** The sensitive globs that hold `path`. */
function sensitiveAt(path: string): typeof SENSITIVE {
  return SENSITIVE.filter(
    ({ glob, unless }) => glob.match(path) && !unless?.match(path),
  );
}
