import { describe, expect, it } from "bun:test";

import { supplyChainFindings } from "./supply-chain";

const flagged = (
  files: readonly { path: string; before?: string; after?: string }[],
) => supplyChainFindings(files).map((f) => `${f.rule} ${f.path}`);

const json = (value: unknown) => JSON.stringify(value);

describe("supplyChainFindings", () => {
  describe("bun.lock", () => {
    const lock = (packages: readonly string[]) =>
      `{\n  "packages": {\n${packages.map((p) => `    ${p},`).join("\n")}\n  }\n}\n`;
    const zod = (version: string) =>
      `"zod": ["zod@${version}", "", {}, "sha512-x"]`;

    it("flags a package new to the lockfile", () => {
      expect(
        flagged([
          {
            after: lock([
              zod("4.0.0"),
              '"@evil/pkg": ["@evil/pkg@1.0.0", "", {}, "sha512-y"]',
            ]),
            before: lock([zod("4.0.0")]),
            path: "bun.lock",
          },
        ]),
      ).toEqual(["new-dependency bun.lock"]);
    });

    it("names the new packages as what an approval covers, not the rest of the lockfile", () => {
      const subject = (zodVersion: string) =>
        supplyChainFindings([
          {
            after: lock([
              zod(zodVersion),
              '"@evil/pkg": ["@evil/pkg@1.0.0", "", {}, "sha512-y"]',
            ]),
            before: lock([zod("4.0.0")]),
            path: "bun.lock",
          },
        ])[0]?.subject;
      expect(subject("4.0.0")).toBe('["@evil/pkg"]');
      expect(subject("4.1.0")).toBe(subject("4.0.0"));
    });

    it("passes a new version, and a new workspace package", () => {
      expect(
        flagged([
          {
            after: lock([
              zod("4.1.0"),
              '"@domicile-desktop/x": ["@domicile-desktop/x@workspace:platform/x"]',
            ]),
            before: lock([zod("4.0.0")]),
            path: "bun.lock",
          },
        ]),
      ).toEqual([]);
    });
  });

  describe("Cargo.lock", () => {
    const crate = (name: string, version: string, source?: string) =>
      `[[package]]\nname = "${name}"\nversion = "${version}"\n${source === undefined ? "" : `source = "${source}"\n`}`;
    const registry = "registry+https://github.com/rust-lang/crates.io-index";

    it("flags a crate new to the lockfile, not a bump or a workspace crate", () => {
      expect(
        flagged([
          {
            after: [
              crate("serde", "1.1.0", registry),
              crate("domicile-new", "0.0.0"),
            ].join("\n"),
            before: crate("serde", "1.0.0", registry),
            path: "Cargo.lock",
          },
        ]),
      ).toEqual([]);
      expect(
        flagged([
          {
            after: [
              crate("serde", "1.0.0", registry),
              crate("evil", "0.1.0", "git+https://x.test/evil"),
            ].join("\n"),
            before: crate("serde", "1.0.0", registry),
            path: "Cargo.lock",
          },
        ]),
      ).toEqual(["new-dependency Cargo.lock"]);
    });
  });

  it("flags trusted dependencies in package.json, not a workspace's own scripts", () => {
    expect(
      flagged([
        {
          after: json({ trustedDependencies: ["evil"] }),
          before: json({}),
          path: "package.json",
        },
        {
          after: json({
            scripts: { postinstall: "node x.js", test: "bun test" },
          }),
          before: json({ scripts: { test: "bun test" } }),
          path: "b/package.json",
        },
        {
          after: json({
            dependencies: { zod: "^4" },
            scripts: { test: "bun test --bail" },
          }),
          before: json({ scripts: { test: "bun test" } }),
          path: "c/package.json",
        },
      ]),
    ).toEqual(["install-script package.json"]);
  });

  it("flags a build script in Cargo.toml or a new build.rs", () => {
    expect(
      flagged([
        {
          after: '[package]\nname = "c"\nbuild = "gen.rs"\n',
          before: '[package]\nname = "c"\n',
          path: "c/Cargo.toml",
        },
        { after: "fn main() {}", path: "d/build.rs" },
        {
          after: "fn main() { x() }",
          before: "fn main() {}",
          path: "e/build.rs",
        },
        {
          after: '[package]\nname = "f"\n[lib]\nproc_macro = true\n',
          before: '[package]\nname = "f"\n',
          path: "f/Cargo.toml",
        },
        {
          after:
            '[package]\nname = "g"\n[lib]\nproc-macro = false\ncrate-type = ["proc-macro"]\n',
          before: '[package]\nname = "g"\n[lib]\nproc-macro = false\n',
          path: "g/Cargo.toml",
        },
        {
          after: '[project]\nname = "h"\nbuild = "b.rs"\n',
          before: '[project]\nname = "h"\n',
          path: "h/Cargo.toml",
        },
        {
          after: '[package]\nname = "i"\nversion = "2.0.0"\n',
          before: '[package]\nname = "i"\nversion = "1.0.0"\n',
          path: "i/Cargo.toml",
        },
      ]),
    ).toEqual([
      "build-script c/Cargo.toml",
      "build-script d/build.rs",
      "build-script f/Cargo.toml",
      "build-script g/Cargo.toml",
      "build-script h/Cargo.toml",
    ]);
  });

  it("flags a flake input that is new or comes from somewhere else", () => {
    const lock = (nodes: Record<string, unknown>) =>
      json({ nodes: { root: {}, ...nodes } });
    const nixpkgs = {
      original: { owner: "NixOS", repo: "nixpkgs", type: "github" },
    };
    expect(
      flagged([
        {
          after: lock({
            evil: { original: { owner: "x", repo: "y", type: "github" } },
            nixpkgs: { ...nixpkgs, locked: { rev: "new" } },
          }),
          before: lock({ nixpkgs: { ...nixpkgs, locked: { rev: "old" } } }),
          path: "flake.lock",
        },
        {
          after: lock({ nixpkgs: { ...nixpkgs, locked: { rev: "newer" } } }),
          before: lock({ nixpkgs }),
          path: "same/flake.lock",
        },
      ]),
    ).toEqual(["flake-input flake.lock"]);
  });

  describe("Nix", () => {
    const release = (tag: string) =>
      `{ url = "https://github.com/cprussin/domicile-builds/releases/download/${tag}/e.tar.zst"; }`;

    it("passes a download moved within the same project", () => {
      expect(
        flagged([
          {
            after: release("engine-s2"),
            before: release("engine-s1"),
            path: "e.nix",
          },
        ]),
      ).toEqual([]);
    });

    it("flags a download from a new place, and a new fetcher or fixed-output derivation", () => {
      expect(
        flagged([
          {
            after:
              '{ url = "https://github.com/someone-else/builds/releases/download/s2/e.tar.zst"; }',
            before: release("engine-s1"),
            path: "e.nix",
          },
          {
            after: "{ a = pkgs.fetchurl { }; b = pkgs.fetchurl { }; }",
            before: "{ a = pkgs.fetchurl { }; }",
            path: "f.nix",
          },
          {
            after:
              '{ outputHashMode = "recursive"; outputHash = "sha256-b="; }',
            before: '{ outputHash = "sha256-a="; }',
            path: "g.nix",
          },
          {
            after:
              '{ outputHashMode = "recursive"; outputHash = "sha256-b="; }',
            before:
              '{ outputHashMode = "recursive"; outputHash = "sha256-a="; }',
            path: "flake.nix",
          },
        ]),
      ).toEqual(["nix-fetch e.nix", "nix-fetch f.nix", "nix-fetch g.nix"]);
    });
  });
});
