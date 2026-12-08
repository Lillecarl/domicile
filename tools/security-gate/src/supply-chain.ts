import { posix } from "node:path";

import { z } from "zod";

import type { ChangedContent } from "./changed-content";
import type { Finding } from "./finding";
import { hasDuplicateKey } from "./json-keys";

/** The files whose before and after text the supply-chain rules read. */
export const SUPPLY_CHAIN_FILES = new Bun.Glob(
  "{**/package.json,**/Cargo.toml,**/build.rs,**/bun.lock,**/Cargo.lock,**/flake.lock,**/*.nix}",
);

/** Nix builtins and fetchers that download, and the attribute that makes a derivation fixed-output (it may use the network). */
const NIX_FETCHES =
  /\b(?:fetchurl|fetchzip|fetchgit|fetchFromGitHub|fetchFromGitLab|fetchTarball|fetchTree|fetchGit|fetchPypi|fetchCrate|outputHashMode)\b/gu;

const NIX_URL = /"(https?:\/\/[^/"]+(?:\/[^/"]+){0,2})/gu;

const packageJson = z.looseObject({
  trustedDependencies: z.array(z.string()).optional(),
});

const cargoToml = z.looseObject({
  // Any of it can make the crate a proc macro (`proc-macro`, the old
  // `proc_macro`, `crate-type = ["proc-macro"]`), which runs at build time.
  lib: z.unknown().optional(),
  package: z.looseObject({ build: z.unknown().optional() }).optional(),
  // `[project]`, Cargo's old name for `[package]`, held whole.
  project: z.unknown().optional(),
});

const flakeLock = z.object({
  nodes: z.record(
    z.string(),
    z.looseObject({
      locked: z.unknown().optional(),
      original: z.unknown().optional(),
    }),
  ),
});

/**
 * Flags what brings in code from outside the repository or runs it at install
 * or build time: a package or crate new to a lockfile, an install or build
 * script, a flake input from a new place or at a new revision, and a Nix
 * download from a new place. A workspace package's own scripts are source like
 * any other, so they pass. A new version of a package or crate already there
 * passes.
 */
export const supplyChainFindings = (
  files: readonly ChangedContent[],
): Finding[] =>
  files.flatMap((file) => {
    const name = file.path.split("/").at(-1) ?? file.path;
    if (name.endsWith(".nix")) {
      return nixFindings(file);
    } else {
      switch (name) {
        case "bun.lock":
          return [
            ...duplicateKeyFindings(file),
            ...(file.before !== undefined && file.after === undefined
              ? [
                  finding(
                    file.path,
                    "new-dependency",
                    "It removes the lockfile, so bun install resolves every dependency afresh, from wherever package.json says.",
                    file.before,
                  ),
                ]
              : []),
            ...newNames(
              file,
              bunLockNames,
              "A package new to the lockfile, from npm.",
            ),
            ...newNames(
              file,
              bunLockSources,
              "A package the lockfile installs from somewhere other than npm at a plain version: a tarball URL, git, GitHub, a file or link, or another registry.",
            ),
            ...patchedDependencyFindings(file, (text) => bunLock(text)),
          ];
        case "Cargo.lock":
          return newNames(
            file,
            cargoLockNames,
            "A crate new to the lockfile, from crates.io or git.",
          );
        case "package.json":
          return packageJsonFindings(file);
        case "Cargo.toml":
          return cargoTomlFindings(file);
        case "build.rs":
          return file.before === undefined
            ? [
                finding(
                  file.path,
                  "build-script",
                  "A new build script, which runs at build time.",
                  new Bun.CryptoHasher("sha256")
                    .update(file.after ?? "")
                    .digest("hex"),
                ),
              ]
            : [];
        case "flake.lock":
          return flakeLockFindings(file);
        default:
          return [];
      }
    }
  });

const newNames = (
  file: ChangedContent,
  names: (text: string) => Set<string>,
  why: string,
): Finding[] => {
  const before = names(file.before ?? "");
  const added = [...names(file.after ?? "")]
    .filter((name) => !before.has(name))
    .sort();
  return added.length > 0
    ? [finding(file.path, "new-dependency", why, JSON.stringify(added))]
    : [];
};

/**
 * The name of each package the lockfile installs, from its parsed `packages`
 * entries, leaving out the workspace's own. A lockfile that doesn't parse is
 * one name, its whole text.
 */
const bunLockNames = (text: string): Set<string> => {
  if (text === "") {
    return new Set();
  }
  const packages = lockPackages(text);
  return packages === undefined
    ? new Set([text])
    : new Set(
        packages.flatMap(({ name, workspace }) =>
          workspace ? [] : [name ?? ""],
        ),
      );
};

/** A lockfile package entry: where it's installed, and what from. */
type LockPackage = {
  readonly path: string;
  readonly spec: unknown;
  readonly registry: unknown;
  /** The name in its spec: up to the first `@` after an optional scope. */
  readonly name: string | undefined;
  /** What follows that `@`. */
  readonly version: string | undefined;
  /** Whether it is one of the workspace's own packages: `workspace:<path>`, where `<path>` is one of the lockfile's `workspaces`. */
  readonly workspace: boolean;
};

/** `text`'s `packages` entries, or `undefined` for a lockfile that doesn't parse. */
const lockPackages = (text: string): LockPackage[] | undefined => {
  const lock = bunLock(text);
  const packages = lock?.packages;
  const workspaces = lock?.workspaces;
  if (
    typeof packages !== "object" ||
    packages === null ||
    typeof workspaces !== "object" ||
    workspaces === null
  ) {
    return undefined;
  }
  return Object.entries(packages).map(([path, entry]) => {
    const [spec, registry] = Array.isArray(entry) ? entry : [];
    const at =
      typeof spec === "string"
        ? spec.indexOf("@", spec.startsWith("@") ? 1 : 0)
        : -1;
    const name = at > 0 ? (spec as string).slice(0, at) : undefined;
    const version = at > 0 ? (spec as string).slice(at + 1) : undefined;
    const workspace =
      version?.startsWith("workspace:") === true &&
      Object.hasOwn(workspaces, version.slice("workspace:".length)) &&
      version.slice("workspace:".length) !== "";
    return { name, path, registry, spec, version, workspace };
  });
};

/** `[[package]]` entries with a `source`: the workspace's own crates have none. */
const cargoLockNames = (text: string): Set<string> =>
  new Set(
    text
      .split("[[package]]")
      .filter((entry) => /^source = /mu.test(entry))
      .flatMap((entry) =>
        [...entry.matchAll(/^name = "([^"]+)"$/gmu)].map(
          ([, name]) => `${name}`,
        ),
      ),
  );

/** `bun.lock` read as the JSONC it is, or `undefined` for text that isn't. */
const bunLock = (text: string): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = Bun.JSONC.parse(text);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

/** A version npm serves by number: `1.2.3`, `1.2.3-beta.1`. */
const PLAIN_VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]*)?$/u;

/**
 * Each lockfile package that doesn't come from npm's registry at a plain
 * version, as `<install path> <name@spec> <registry>`: what `bun install
 * --frozen-lockfile` fetches from wherever its spec or registry says (a
 * tarball URL, `github:`, `git+`, `file:`, `link:`), under any name. A
 * workspace's own packages are the repository's code. A lockfile that
 * doesn't parse is one entry, its whole text.
 */
const bunLockSources = (text: string): Set<string> => {
  if (text === "") {
    return new Set();
  }
  const packages = lockPackages(text);
  if (packages === undefined) {
    return new Set([text]);
  }
  return new Set(
    packages.flatMap(({ path, registry, spec, version, workspace }) =>
      workspace ||
      (version !== undefined &&
        PLAIN_VERSION.test(version) &&
        (registry === undefined || registry === ""))
        ? []
        : [`${path} ${JSON.stringify(spec)} ${JSON.stringify(registry)}`],
    ),
  );
};

/**
 * Flags a lockfile or package.json with an object holding the same key twice:
 * bun reads the first, the gate's parsers the last, so what the gate checks
 * would not be what bun installs. Text the scan can't finish is held too.
 */
const duplicateKeyFindings = (file: ChangedContent): Finding[] => {
  if (file.after === undefined) {
    return [];
  }
  let duplicated: boolean;
  try {
    duplicated = hasDuplicateKey(file.after);
  } catch {
    duplicated = true;
  }
  return duplicated
    ? [
        finding(
          file.path,
          "install-script",
          "It has the same key twice in one object, or a comment or single quote bun never writes, which bun and the gate may read differently.",
          new Bun.CryptoHasher("sha256").update(file.after).digest("hex"),
        ),
      ]
    : [];
};

/**
 * Flags a change to `patchedDependencies`, which has `bun install` apply a
 * patch file to a dependency's code (none is patched today).
 */
const patchedDependencyFindings = (
  file: ChangedContent,
  read: (text: string) => Record<string, unknown> | undefined,
): Finding[] => {
  const patched = (text: string | undefined) =>
    JSON.stringify(read(text ?? "{}")?.patchedDependencies ?? null);
  return patched(file.before) === patched(file.after)
    ? []
    : [
        finding(
          file.path,
          "install-script",
          "It changes which dependencies bun install patches, and with what.",
          JSON.stringify([patched(file.before), patched(file.after)]),
        ),
      ];
};

/**
 * The files `patchedDependencies` in `lock`, the root `bun.lock`, names: the
 * patches `bun install` applies, which change a dependency's code.
 */
export const patchFilesOf = (lock: string | undefined): string[] => {
  const patched = bunLock(lock ?? "")?.patchedDependencies;
  return typeof patched === "object" && patched !== null
    ? Object.values(patched)
        .filter((path): path is string => typeof path === "string")
        // As git spells it: `./patches/x.patch` and `patches//x.patch` are
        // `patches/x.patch`.
        .map((path) => posix.normalize(path))
    : [];
};

/**
 * Whether `path`, from `patchFilesOf`, names a file in the repository the
 * way git does: relative, and inside it. `../<checkout>/patches/x.patch` is
 * the same file to bun but never matches the path git reports a change to.
 */
const isPlainPatchPath = (path: string): boolean =>
  !path.startsWith("/") && !path.split("/").includes("..");

/**
 * Flags a change to a file `patchedDependencies` names. A patch named by a
 * path whose changes the gate can't see is held on every pull request until
 * the lockfile names it plainly.
 */
export const patchFileFindings = (
  paths: readonly string[],
  patchFiles: readonly string[],
): Finding[] => [
  ...paths
    .filter((path) => patchFiles.includes(path))
    .map((path) =>
      finding(
        path,
        "install-script",
        "bun install applies it to a dependency's code.",
        path,
      ),
    ),
  ...[...new Set(patchFiles.filter((path) => !isPlainPatchPath(path)))].map(
    (path) =>
      finding(
        "bun.lock",
        "install-script",
        "It names a patch bun install applies by an absolute path or one outside the repository, so the gate can't see changes to it.",
        path,
      ),
  ),
];

const packageJsonFindings = (file: ChangedContent): Finding[] => [
  ...duplicateKeyFindings(file),
  ...trustedFindings(file),
  ...patchedDependencyFindings(file, (text) => {
    try {
      return JSON.parse(text);
    } catch {
      return { patchedDependencies: text };
    }
  }),
];

const trustedFindings = (file: ChangedContent): Finding[] => {
  const before = packageJson.parse(JSON.parse(file.before ?? "{}"));
  const after = packageJson.parse(JSON.parse(file.after ?? "{}"));
  const changed =
    JSON.stringify(before.trustedDependencies) !==
    JSON.stringify(after.trustedDependencies);
  return changed
    ? [
        finding(
          file.path,
          "install-script",
          "It changes which dependencies may run scripts when installed.",
          JSON.stringify([
            before.trustedDependencies,
            after.trustedDependencies,
          ]),
        ),
      ]
    : [];
};

const cargoTomlFindings = (file: ChangedContent): Finding[] => {
  const build = (text: string | undefined) => {
    const manifest = cargoToml.parse(Bun.TOML.parse(text ?? ""));
    return JSON.stringify([
      manifest.package?.build,
      manifest.lib,
      manifest.project,
    ]);
  };
  const renamesBefore = cargoRenames(file.before);
  const renamesAfter = cargoRenames(file.after);
  return [
    ...(build(file.before) === build(file.after)
      ? []
      : [
          finding(
            file.path,
            "build-script",
            "It changes what runs at build time.",
            JSON.stringify([build(file.before), build(file.after)]),
          ),
        ]),
    ...(renamesBefore === renamesAfter
      ? []
      : [
          finding(
            file.path,
            "crate-rename",
            'It names a crate as another (`harmless = { package = "libc" }`), so the code readers take its paths for that name\'s.',
            JSON.stringify([renamesBefore, renamesAfter]),
          ),
        ]),
  ];
};

/**
 * Each dependency a manifest renames, in any dependency table (a target's
 * and the workspace's too), as `local=package`, sorted.
 */
const cargoRenames = (text: string | undefined): string => {
  const renames: string[] = [];
  const walk = (value: unknown, path: readonly string[]) => {
    if (typeof value !== "object" || value === null) {
      return;
    }
    for (const [key, inner] of Object.entries(value)) {
      if (
        /dependencies$/u.test(path.at(-1) ?? "") &&
        typeof inner === "object" &&
        inner !== null &&
        "package" in inner
      ) {
        renames.push(`${key}=${String(inner.package)}`);
      } else {
        walk(inner, [...path, key]);
      }
    }
  };
  walk(Bun.TOML.parse(text ?? ""), []);
  return JSON.stringify(renames.sort());
};

// Nix fetches what `locked` names, not `original`: a new revision can be any
// commit GitHub serves through the repository, a fork's among them, so each
// is held like a new source.
const flakeLockFindings = (file: ChangedContent): Finding[] => {
  const origins = (text: string | undefined) =>
    new Map(
      Object.entries(
        flakeLock.parse(JSON.parse(text ?? '{"nodes":{}}')).nodes,
      ).map(([name, { locked, original }]) => [
        name,
        JSON.stringify({ locked, original }),
      ]),
    );
  const before = origins(file.before);
  const moved = [...origins(file.after)]
    .filter(([name, origin]) => before.get(name) !== origin)
    .sort();
  return moved.length > 0
    ? [
        finding(
          file.path,
          "flake-input",
          "A flake input that is new, comes from somewhere else or is locked to another revision.",
          JSON.stringify(moved),
        ),
      ]
    : [];
};

/** A URL is new when the file had none with the same host and first two path segments. */
const nixFindings = (file: ChangedContent): Finding[] => {
  const before = file.before ?? "";
  const after = file.after ?? "";
  const places = (text: string) =>
    new Set([...text.matchAll(NIX_URL)].map(([, place]) => `${place}`));
  const known = places(before);
  const fetches = (text: string) => (text.match(NIX_FETCHES) ?? []).toSorted();
  const fresh = [...places(after)].filter((place) => !known.has(place)).sort();
  return fresh.length > 0 || fetches(after).length > fetches(before).length
    ? [
        finding(
          file.path,
          "nix-fetch",
          "It downloads from a new place at build time.",
          JSON.stringify([fresh, fetches(before), fetches(after)]),
        ),
      ]
    : [];
};

const finding = (
  path: string,
  rule: string,
  why: string,
  subject: string,
): Finding => ({ path, rule, subject, why });
