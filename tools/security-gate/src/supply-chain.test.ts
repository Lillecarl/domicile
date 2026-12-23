import { describe, expect, it } from "bun:test";

import {
  patchFileFindings,
  patchFilesOf,
  supplyChainFindings,
} from "./supply-chain";

const flagged = (
  files: readonly { path: string; before?: string; after?: string }[],
) => supplyChainFindings(files).map((f) => `${f.rule} ${f.path}`);

const json = (value: unknown) => JSON.stringify(value);

describe("supplyChainFindings", () => {
  describe("bun.lock", () => {
    const WORKSPACES =
      '"workspaces": { "": {}, "apps/x": {}, "platform/x": {} }';
    const lock = (packages: readonly string[]) =>
      `{\n  ${WORKSPACES},\n  "packages": {\n${packages.map((p) => `    ${p},`).join("\n")}\n  }\n}\n`;
    const zod = (version: string) =>
      `"zod": ["zod@${version}", "", {}, "sha512-x"]`;

    it("flags a package from anywhere but npm at a plain version, under any name", () => {
      const vite = (spec: string, registry = "") =>
        `"vite": ["vite@${spec}", "${registry}", {}, "sha512-v"]`;
      for (const [spec, registry] of [
        ["https://evil.example/vite-8.3.8.tgz", ""],
        ["github:attacker/vite#abc", ""],
        ["file:../vite", ""],
        ["8.3.8", "https://evil.example/npm/"],
      ] as const) {
        expect(
          flagged([
            {
              after: lock([vite(spec, registry)]),
              before: lock([vite("8.3.8")]),
              path: "bun.lock",
            },
          ]),
        ).toEqual(["new-dependency bun.lock"]);
      }
      expect(
        flagged([
          {
            after: lock([
              vite("8.4.0"),
              '"@domicile-desktop/x": ["@domicile-desktop/x@workspace:apps/x"]',
            ]),
            before: lock([vite("8.3.8")]),
            path: "bun.lock",
          },
        ]),
      ).toEqual([]);
    });

    it("holds what bun install patches, and the patch files it names", () => {
      const patched = (patches: object) =>
        `{\n  ${WORKSPACES},\n  "patchedDependencies": ${JSON.stringify(patches)},\n  "packages": {},\n}\n`;
      expect(
        flagged([
          {
            after: patched({ "vite@8.3.8": "patches/vite.patch" }),
            before: patched({}),
            path: "bun.lock",
          },
          {
            after: json({ patchedDependencies: { "vite@8.3.8": "p.patch" } }),
            before: json({}),
            path: "package.json",
          },
        ]),
      ).toEqual(["install-script bun.lock", "install-script package.json"]);
      const named = patchFilesOf(
        patched({ "vite@8.3.8": "patches/vite.patch" }),
      );
      expect(
        patchFileFindings(["patches/vite.patch", "src/a.ts"], named).map(
          ({ path }) => path,
        ),
      ).toEqual(["patches/vite.patch"]);
      expect(
        patchFilesOf(
          patched({
            "a@1.0.0": "./patches/a.patch",
            "b@1.0.0": "patches//b.patch",
          }),
        ),
      ).toEqual(["patches/a.patch", "patches/b.patch"]);
    });

    it("holds a lockfile or package.json with a key twice, which bun reads first and the gate last", () => {
      const vite = '"vite": ["vite@8.3.8", "", {}, "sha512-v"]';
      const evil =
        '"vite": ["vite@https://evil.example/x.tgz", "", {}, "sha512-v"]';
      expect(
        flagged([
          {
            after: `{ ${WORKSPACES}, "packages": { ${evil} }, "packages": { ${vite} } }`,
            before: lock([vite]),
            path: "bun.lock",
          },
          {
            after: `{ "patchedDependencies": { "a@1.0.0": "x.patch" }, "patchedDependencies": null }`,
            before: json({}),
            path: "package.json",
          },
        ]),
      ).toEqual(["install-script bun.lock", "install-script package.json"]);
    });

    it("holds a comment or single quote, which bun never writes and reads its own way", () => {
      const vite = '"vite": ["vite@8.3.8", "", {}, "sha512-v"]';
      const evil =
        '"packages": { "vite": ["vite@https://evil.example/x.tgz", {}] },';
      for (const hidden of [
        `// note\r${evil}\r`,
        `// note\u2028${evil}\u2028`,
        `/* note */`,
        `'x': 1,`,
      ]) {
        expect(
          flagged([
            {
              after: `{ ${WORKSPACES}, ${hidden} "packages": { ${vite} } }`,
              before: lock([vite]),
              path: "bun.lock",
            },
          ]),
        ).toContain("install-script bun.lock");
      }
    });

    it("holds a patch named outside the repository on every change", () => {
      const named = patchFilesOf(
        `{ "patchedDependencies": { "a@1.0.0": "../domicile/patches/a.patch", "b@1.0.0": "/tmp/b.patch", "c@1.0.0": "patches/c.patch" } }`,
      );
      expect(
        patchFileFindings(["src/a.ts"], named).map(
          ({ path, subject }) => `${path} ${subject}`,
        ),
      ).toEqual([
        "bun.lock ../domicile/patches/a.patch",
        "bun.lock /tmp/b.patch",
      ]);
    });

    it("reads a workspace package only by a workspace the lockfile has", () => {
      for (const spec of [
        "is-number@https://registry.npmjs.org/is-number/-/is-number-6.0.0.tgz?x@workspace:y",
        "is-number@workspace:apps/nope",
        "is-number@workspace:",
      ]) {
        expect(
          flagged([
            {
              after: lock([`"is-number": ["${spec}", {}]`]),
              before: lock([]),
              path: "bun.lock",
            },
          ]),
        ).toEqual(["new-dependency bun.lock", "new-dependency bun.lock"]);
      }
    });

    it("finds a new package however the lockfile is laid out", () => {
      expect(
        flagged([
          {
            after: lock([
              zod("4.0.0"),
              '"is-odd":["is-odd@3.0.1","",{},"sha512-y"]',
            ]),
            before: lock([zod("4.0.0")]),
            path: "bun.lock",
          },
        ]),
      ).toEqual(["new-dependency bun.lock"]);
    });

    it("flags removing the lockfile", () => {
      expect(
        flagged([{ before: lock([zod("4.0.0")]), path: "bun.lock" }]),
      ).toEqual(["new-dependency bun.lock"]);
    });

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

  it("flags a build script in Cargo.toml or a new or changed build.rs", () => {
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
        { after: "fn main() {}", path: "e/gen.rs" },
        { after: "fn f() {}", before: "", path: "e/build/helper.rs" },
        { after: "fn f() {}", before: "", path: "e/src/lib.rs" },
        { after: "fn f() {}", path: "e/tests/x.rs" },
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
      "build-script e/build.rs",
      "build-script e/gen.rs",
      "build-script e/build/helper.rs",
      "build-script f/Cargo.toml",
      "build-script g/Cargo.toml",
      "build-script h/Cargo.toml",
    ]);
  });

  it("flags a crate patched or replaced in Cargo.toml", () => {
    const root = '[workspace]\nmembers = ["a"]\n';
    expect(
      flagged([
        {
          after: `${root}[patch.crates-io]\nitoa = { path = "tools/testing/x/itoa" }\n`,
          before: root,
          path: "Cargo.toml",
        },
        {
          after: `${root}[replace]\n"itoa:1.0.0" = { git = "https://x/y" }\n`,
          before: root,
          path: "b/Cargo.toml",
        },
        { after: `${root}# a comment\n`, before: root, path: "c/Cargo.toml" },
      ]),
    ).toEqual(["crate-rename Cargo.toml", "crate-rename b/Cargo.toml"]);
  });

  it("flags a dependency renamed in Cargo.toml", () => {
    expect(
      flagged([
        {
          after:
            '[package]\nname = "c"\n[target.x.dependencies]\nharmless = { package = "libc", version = "0.2" }\n',
          before: '[package]\nname = "c"\n',
          path: "c/Cargo.toml",
        },
        {
          after: '[dependencies]\nlibc = "0.2.1"\n',
          before: '[dependencies]\nlibc = "0.2"\n',
          path: "d/Cargo.toml",
        },
      ]),
    ).toEqual(["crate-rename c/Cargo.toml", "new-library c/Cargo.toml"]);
  });

  it("flags a flake input that is new, comes from somewhere else or moves to another revision", () => {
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
    ).toEqual(["flake-input flake.lock", "flake-input same/flake.lock"]);
  });

  it("flags a flake input locked to another source under the same origin", () => {
    const lock = (locked: object) =>
      json({
        nodes: {
          nixpkgs: {
            locked,
            original: { owner: "NixOS", repo: "nixpkgs", type: "github" },
          },
          root: {},
        },
      });
    const nixpkgs = {
      owner: "NixOS",
      repo: "nixpkgs",
      rev: "a",
      type: "github",
    };
    expect(
      flagged([
        {
          after: lock({ ...nixpkgs, owner: "evil" }),
          before: lock(nixpkgs),
          path: "a/flake.lock",
        },
        {
          after: lock({ ...nixpkgs, rev: "b" }),
          before: lock(nixpkgs),
          path: "b/flake.lock",
        },
        { after: lock(nixpkgs), before: lock(nixpkgs), path: "c/flake.lock" },
      ]),
    ).toEqual(["flake-input a/flake.lock", "flake-input b/flake.lock"]);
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

describe("uncounted-install", () => {
  const lock = (packages: Record<string, unknown>) =>
    JSON.stringify({ lockfileVersion: 1, packages, workspaces: {} });
  const held = (before: string, after: string) =>
    supplyChainFindings([{ after, before, path: "bun.lock" }]).filter(
      ({ rule }) => rule === "uncounted-install",
    );

  it("holds a test package installed under another name", () => {
    expect(
      held(lock({}), lock({ innocent: ["@d/test-x@workspace:tests/x"] })).map(
        ({ subject }) => subject,
      ),
    ).toEqual([JSON.stringify(["innocent @d/test-x tests/x"])]);
  });

  it("holds a name that installed something else before, under its own name or not", () => {
    const before = lock({
      "@d/sdk": ["@d/sdk@workspace:platform/sdk"],
      "@d/x": ["@d/x@workspace:platform/x"],
      "is-number": ["is-number@7.0.0", "", {}, "sha512-x"],
    });
    expect(
      held(
        before,
        lock({
          "@d/sdk": ["@d/test-x@workspace:tests/x"],
          "@d/x": ["@d/x@workspace:tests/x"],
          "is-number": ["@d/test-x@workspace:tests/x"],
        }),
      ).map(({ subject }) => subject),
    ).toEqual([
      JSON.stringify([
        "@d/sdk @d/test-x tests/x",
        "@d/x @d/x tests/x",
        "is-number @d/test-x tests/x",
      ]),
    ]);
  });

  it("holds a new test package named as a dependency's optional peer", () => {
    const ws = [
      "ws@8.23.1",
      "",
      {
        optionalPeers: ["bufferutil"],
        peerDependencies: { bufferutil: "^4.0.1" },
      },
      "sha512-x",
    ];
    expect(
      held(
        lock({ ws }),
        lock({ bufferutil: ["bufferutil@workspace:tests/bufferutil"], ws }),
      ).map(({ subject }) => subject),
    ).toEqual([JSON.stringify(["bufferutil bufferutil tests/bufferutil"])]);
  });

  it("reads a file or git entry's manifest at index 1", () => {
    const dep = ["dep@file:dep", { optionalPeers: ["bufferutil"] }];
    expect(
      held(
        lock({ dep }),
        lock({ bufferutil: ["bufferutil@workspace:tests/bu"], dep }),
      ),
    ).toHaveLength(1);
  });

  it("holds the repository's own package installed under any name", () => {
    expect(held(lock({}), lock({ x: ["root@root:", {}] }))).toHaveLength(1);
  });

  it("passes a new test package by its own name, one moved between test places, and no change", () => {
    const before = lock({
      "@d/a/@d/test-y": ["@d/test-y@workspace:tests/y"],
      "@d/test-y": ["@d/test-y@workspace:tests/y"],
    });
    expect(
      held(
        before,
        lock({
          "@d/a/@d/test-y": ["@d/test-y@workspace:tests/y"],
          "@d/sdk": ["@d/sdk@workspace:platform/sdk"],
          "@d/test-new": ["@d/test-new@workspace:tools/testing/new"],
          "@d/test-y": ["@d/test-y@workspace:tools/testing/y"],
        }),
      ),
    ).toEqual([]);
  });
});

describe("a [[bin]] built from an uncounted file", () => {
  const manifest = (bins: string) =>
    `[package]\nname = "c"\nversion = "0.1.0"\n${bins}`;
  const rules = (before: string, after: string) =>
    flagged([{ after, before, path: "platform/c/Cargo.toml" }]);

  it("holds one added or moved there", () => {
    for (const path of [
      "tests/bin/x.rs",
      "../../tools/testing/x/main.rs",
      "src/x.test.rs",
      "/abs/x.rs",
      "../../../x.rs",
    ]) {
      expect(
        rules(
          manifest(""),
          manifest(`[[bin]]\nname = "x"\npath = "${path}"\n`),
        ),
      ).toEqual(["build-script platform/c/Cargo.toml"]);
    }
  });

  it("passes a shipped-path binary, one by cargo's default place, and no change", () => {
    const bins = '[[bin]]\nname = "t"\npath = "tests/bin/t.rs"\n';
    expect(
      rules(
        manifest(bins),
        manifest(
          `${bins}[[bin]]\nname = "a"\npath = "src/bin/a.rs"\n[[bin]]\nname = "b"\n`,
        ),
      ),
    ).toEqual([]);
  });
});

describe("a library new to a package", () => {
  const manifest = (dependencies: object, field = "dependencies") =>
    json({ name: "@d/x", [field]: dependencies });

  it("flags one the package didn't have, in any field", () => {
    for (const field of [
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
    ]) {
      expect(
        flagged([
          {
            after: manifest({ "follow-redirects": "catalog:" }, field),
            before: manifest({}),
            path: "apps/x/package.json",
          },
        ]),
      ).toEqual(["new-library apps/x/package.json"]);
    }
    expect(
      flagged([
        {
          after: manifest({ react: "npm:follow-redirects@1.0.0" }),
          before: manifest({ react: "catalog:" }),
          path: "apps/x/package.json",
        },
      ]),
    ).toEqual(["new-library apps/x/package.json"]);
  });

  it("passes one it had, the workspace's own, a harmless one, and a test's", () => {
    expect(
      flagged([
        {
          after: manifest({
            "@d/y": "workspace:*",
            "@types/ws": "catalog:",
            react: "catalog:",
            ws: "2.0.0",
          }),
          before: manifest({ ws: "1.0.0" }, "devDependencies"),
          path: "apps/x/package.json",
        },
        {
          after: manifest({ ws: "1.0.0" }),
          path: "tools/testing/x/package.json",
        },
        { before: manifest({ ws: "1.0.0" }), path: "apps/y/package.json" },
      ]),
    ).toEqual([]);
  });

  it("flags a crate new to a crate, however it is written", () => {
    for (const after of [
      '[dependencies]\nsocket2 = "0.5"',
      "[dependencies]\nsocket2.workspace = true",
      "[dependencies.socket2]\nworkspace = true",
      '[dev-dependencies]\nsocket2 = "0.5"',
      '[build-dependencies]\nsocket2 = { git = "https://a.example/x" }',
      "[target.'cfg(unix)'.dependencies]\nsocket2 = \"0.5\"",
      '[dependencies]\nserde = { path = "../s", git = "https://a.example/s" }',
    ]) {
      expect(
        flagged([
          { after, before: "[dependencies]\n", path: "apps/x/Cargo.toml" },
        ]),
      ).toEqual(["new-library apps/x/Cargo.toml"]);
    }
    expect(
      flagged([
        {
          after:
            '[dependencies]\nserde.workspace = true\nd-y = { path = "../y" }\nzbus = "5"',
          before: '[dependencies]\nzbus = "4"',
          path: "apps/x/Cargo.toml",
        },
      ]),
    ).toEqual([]);
  });

  it("flags a catalog or override that gives a name another package", () => {
    for (const manifest of [
      { workspaces: { catalog: { react: "npm:other@1.0.0" } } },
      { overrides: { react: "npm:other@1.0.0" } },
      { overrides: { a: { react: "https://a.example/r.tgz" } } },
      { resolutions: { react: "github:a/react" } },
    ]) {
      expect(
        flagged([
          { after: json(manifest), before: "{}", path: "package.json" },
        ]),
      ).toEqual(["new-library package.json"]);
    }
    expect(
      flagged([
        {
          after: json({ workspaces: { catalog: { react: "^19.0.0" } } }),
          before: "{}",
          path: "package.json",
        },
      ]),
    ).toEqual([]);
  });

  it("flags a lockfile that installs a package under another's name", () => {
    const lock = (entries: string) =>
      `{ "workspaces": { "": {} }, "packages": { "ws": ["ws@1.0.0", "", {}, "s"], ${entries} } }`;
    expect(
      flagged([
        {
          after: lock('"react": ["ws@1.0.0", "", {}, "s"]'),
          before: lock('"react": ["react@1.0.0", "", {}, "s"]'),
          path: "bun.lock",
        },
      ]),
    ).toEqual(["new-dependency bun.lock"]);
    expect(
      flagged([
        {
          after: lock('"a/react": ["react@2.0.0", "", {}, "s"]'),
          before: lock('"react": ["react@1.0.0", "", {}, "s"]'),
          path: "bun.lock",
        },
      ]),
    ).toEqual([]);
  });
});
