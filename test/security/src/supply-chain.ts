import { z } from "zod";

import type { ChangedContent } from "./changed-content";
import type { Finding } from "./finding";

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
    z.looseObject({ original: z.unknown().optional() }),
  ),
});

/**
 * Flags what brings in code from outside the repository or runs it at install
 * or build time: a package or crate new to a lockfile, an install or build
 * script, a flake input from a new place, and a Nix download from a new place.
 * A workspace package's own scripts are source like any other, so they pass.
 * A new version of what is already there passes.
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
          return newNames(
            file,
            bunLockNames,
            "A package new to the lockfile, from npm.",
          );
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

/** `"<install path>": ["<name>@<version>", ...]`, leaving out workspace packages. */
const bunLockNames = (text: string): Set<string> =>
  new Set(
    [...text.matchAll(/^\s+"[^"]+": \["((?:@[^@"/]+\/)?[^@"]+)@([^"]*)"/gmu)]
      .filter(([, , version]) => !version?.startsWith("workspace:"))
      .map(([, name]) => `${name}`),
  );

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

const packageJsonFindings = (file: ChangedContent): Finding[] => {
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
  return build(file.before) === build(file.after)
    ? []
    : [
        finding(
          file.path,
          "build-script",
          "It changes what runs at build time.",
          JSON.stringify([build(file.before), build(file.after)]),
        ),
      ];
};

const flakeLockFindings = (file: ChangedContent): Finding[] => {
  const origins = (text: string | undefined) =>
    new Map(
      Object.entries(
        flakeLock.parse(JSON.parse(text ?? '{"nodes":{}}')).nodes,
      ).map(([name, node]) => [name, JSON.stringify(node.original)]),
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
          "A flake input that is new or comes from somewhere else.",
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
