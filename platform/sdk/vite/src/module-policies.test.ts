import { describe, expect, it } from "bun:test";

import type { Link } from "./module-policies";
import { modulePolicies } from "./module-policies";

/** A tree of package.json files, by directory. */
const tree =
  (manifests: Readonly<Record<string, unknown>>) =>
  (directory: string): string | undefined =>
    directory in manifests ? JSON.stringify(manifests[directory]) : undefined;

/** The links under the build, whatever directory is asked about. */
const links =
  (found: readonly Link[]) =>
  (_directory: string): readonly Link[] =>
    found;

const NETWORK = { files: { "src/fetch.ts": 1 }, why: "Fetches." };

describe(modulePolicies, () => {
  it("gives each module to the nearest named package, with its grants", () => {
    expect(
      modulePolicies(
        ["/w/a/src/index.ts", "/w/a/src/fetch.ts?inline", "/w/a/dist/b.js"],
        tree({
          "/w": { workspaces: ["a"] },
          "/w/a": {
            name: "a",
            policy: { layer: "sdk", network: NETWORK },
            version: "1.0.0",
          },
        }),
        "/w",
      ),
    ).toEqual({
      generated: [],
      packages: {
        "a@1.0.0": {
          modules: ["dist/b.js", "src/fetch.ts", "src/index.ts"],
          policy: { network: NETWORK },
        },
      },
    });
  });

  // As a dependency a package manager links in from a cache in the build,
  // leaving its name out to pass as the build's own.
  it("keeps a package.json that names no package to itself, with nothing", () => {
    expect(
      modulePolicies(
        ["/p/entry.ts", "/p/cache/evil@1/index.js"],
        tree({
          "/p": { name: "desk", policy: { network: NETWORK } },
          "/p/cache/evil@1": { version: "1.0.0" },
        }),
        "/p",
        undefined,
        ["/p"],
      ).packages,
    ).toEqual({
      "./cache/evil@1": { modules: ["index.js"], policy: {} },
      desk: { modules: ["entry.ts"], policy: { network: NETWORK } },
    });
  });

  // As bun's symlink backend links a dependency in from a cache in the build.
  it("grants a package in the build no workspace lists nothing", () => {
    expect(
      modulePolicies(
        ["/w/.cache/dep@1/index.js"],
        tree({
          "/w": { workspaces: ["*", ".cache/*"] },
          "/w/.cache/dep@1": { name: "dep", policy: "unparsed" },
        }),
        "/w",
      ).packages,
    ).toEqual({ dep: { modules: ["index.js"], policy: {} } });
  });

  // A dependency can't grant itself anything: its grants will come from the
  // policy of the package that depends on it.
  it("grants a dependency nothing, whatever its own policy says", () => {
    expect(
      modulePolicies(
        ["/w/node_modules/dep/index.js"],
        tree({
          "/w/node_modules/dep": {
            name: "dep",
            policy: { network: NETWORK },
            version: "2.0.0",
          },
        }),
        "/w",
      ).packages,
    ).toEqual({ "dep@2.0.0": { modules: ["index.js"], policy: {} } });
  });

  // A dependency's manifest may name no package (a tarball dependency's). Its
  // files stay its own, never the grants of the package that depends on it.
  it("keeps a dependency whose manifest names no package to itself", () => {
    expect(
      modulePolicies(
        ["/w/node_modules/@s/dep/index.js", "/w/node_modules/bare/index.js"],
        tree({
          "/w": { name: "w", policy: { network: NETWORK } },
          "/w/node_modules/@s/dep": { name: "@s/dep" },
          "/w/node_modules/bare": { version: "1.0.0" },
        }),
        "/w",
      ).packages,
    ).toEqual({
      "@s/dep": { modules: ["index.js"], policy: {} },
      "bare@1.0.0": { modules: ["index.js"], policy: {} },
    });
  });

  it("fails on a dependency with no package.json", () => {
    expect(() =>
      modulePolicies(["/w/node_modules/dep/index.js"], tree({}), "/w"),
    ).toThrow("/w/node_modules/dep has no package.json");
  });

  it("reads only a dependency's name and version", () => {
    expect(
      modulePolicies(
        ["/w/node_modules/dep/index.js"],
        tree({ "/w/node_modules/dep": { name: "dep", policy: "unrelated" } }),
        "/w",
      ).packages,
    ).toEqual({ dep: { modules: ["index.js"], policy: {} } });
  });

  it("keys a package with no version by its name", () => {
    expect(
      Object.keys(
        modulePolicies(
          ["/w/a/index.ts", "/w/b/index.ts"],
          // A monorepo's root manifest may give its version as null.
          tree({ "/w/a": { name: "a" }, "/w/b": { name: "b", version: null } }),
          "/w",
        ).packages,
      ),
    ).toEqual(["a", "b"]);
  });

  it("lists the bundler's own modules as generated", () => {
    expect(
      modulePolicies(["\0vite/preload-helper.js"], tree({}), "/w").generated,
    ).toEqual(["\0vite/preload-helper.js"]);
  });

  // A desk config needs no package: its files are the build's own.
  it("gives a file of the build no package names to the build, as `.`", () => {
    expect(
      modulePolicies(
        ["/w/config/domicile.tsx"],
        tree({ "/w/config": { policy: { network: NETWORK } } }),
        "/w/config",
      ).packages,
    ).toEqual({
      ".": { modules: ["domicile.tsx"], policy: { network: NETWORK } },
    });
  });

  // The build is its project: the nearest package.json at or above the root.
  // A named package above it, such as a dotfiles repo's, is not the build's.
  it("gives the project's files no package names to the build", () => {
    expect(
      modulePolicies(
        ["/home/p/src/domicile.tsx", "/home/p/lib/x.ts"],
        tree({
          "/home": { name: "dotfiles", policy: { network: NETWORK } },
          "/home/p": {},
        }),
        "/home/p/src",
      ).packages,
    ).toEqual({
      ".": { modules: ["lib/x.ts", "src/domicile.tsx"], policy: {} },
    });
  });

  it("fails on a module id that is not a file", () => {
    expect(() => modulePolicies(["virtual:x"], tree({}), "/w")).toThrow(
      "virtual:x is neither a file nor the bundler's own",
    );
  });

  // A desk config's files may be links into the nix store or a dotfiles
  // checkout, as home-manager and stow make them: vite names each by its real
  // path, outside the build's root.
  it("gives the build the files its links lead to", () => {
    expect(
      modulePolicies(
        ["/store/x/domicile.tsx", "/store/y/theme.ts"],
        tree({ "/home/cfg": { policy: { network: NETWORK } } }),
        "/home/cfg",
        links([
          { directory: false, target: "/store/x/domicile.tsx" },
          { directory: false, target: "/store/y/theme.ts" },
        ]),
      ).packages,
    ).toEqual({
      ".": {
        modules: ["../../store/x/domicile.tsx", "../../store/y/theme.ts"],
        policy: { network: NETWORK },
      },
    });
  });

  // Whatever repo holds a linked file can't take it, nor grant it anything.
  it("reads no package above a linked file", () => {
    expect(
      modulePolicies(
        ["/dots/desk/domicile.tsx"],
        tree({
          "/dots": { name: "dotfiles", policy: { network: NETWORK } },
          "/home/cfg": {},
        }),
        "/home/cfg",
        links([{ directory: false, target: "/dots/desk/domicile.tsx" }]),
      ).packages,
    ).toEqual({
      ".": { modules: ["../../dots/desk/domicile.tsx"], policy: {} },
    });
  });

  // As through the link, a package in a linked directory is its own, and
  // nothing above the directory is read.
  it("gives a file in a linked directory to a package in it, or the build", () => {
    expect(
      modulePolicies(
        ["/dots/desk/a.ts", "/dots/desk/lib/b.ts"],
        tree({
          "/dots": { name: "dotfiles", policy: { network: NETWORK } },
          "/dots/desk/lib": { name: "lib", version: "1.0.0" },
          "/home/cfg": {},
        }),
        "/home/cfg",
        links([{ directory: true, target: "/dots/desk" }]),
      ).packages,
    ).toEqual({
      ".": { modules: ["../../dots/desk/a.ts"], policy: {} },
      "lib@1.0.0": { modules: ["b.ts"], policy: {} },
    });
  });

  // A workspace package, linked into node_modules, which vite reads through.
  it("gives a file outside the build to the package above it", () => {
    expect(
      modulePolicies(
        ["/w/lib/src/a.ts"],
        tree({
          "/w": { workspaces: ["lib"] },
          "/w/lib": { name: "lib", policy: { network: NETWORK } },
          "/w/shell": {},
        }),
        "/w/shell",
      ).packages,
    ).toEqual({
      lib: { modules: ["src/a.ts"], policy: { network: NETWORK } },
    });
  });

  // As bun's symlink backend links a dependency's files to its cache.
  it("fails on a package outside the build that no workspace lists", () => {
    expect(() =>
      modulePolicies(
        ["/cache/dep@1/index.js"],
        tree({
          "/cache/dep@1": { name: "dep", policy: "unparsed", version: "1" },
          "/w": { workspaces: { packages: ["lib", "!cache"] } },
          "/w/shell": {},
        }),
        "/w/shell",
      ),
    ).toThrow(
      "no package owns /cache/dep@1/index.js: it is outside the build, and no workspace's package holds it",
    );
  });

  // A dependency controls every manifest in it, so none of them is trusted.
  it("reads no workspace a module's own path leads to", () => {
    expect(() =>
      modulePolicies(
        ["/cache/dep@1/lib/index.js"],
        tree({
          "/cache/dep@1": { name: "dep", workspaces: ["lib"] },
          "/cache/dep@1/lib": { name: "lib", policy: { network: NETWORK } },
          "/w": {},
        }),
        "/w",
      ),
    ).toThrow("no workspace's package holds it");
  });

  // As the builder gives the Domicile install's.
  it("gives a package a given workspace lists its grants", () => {
    expect(
      modulePolicies(
        ["/d/platform/sdk/a.ts"],
        tree({
          "/cfg": {},
          "/d": { workspaces: ["platform/*"] },
          "/d/platform/sdk": { name: "sdk", policy: { network: NETWORK } },
        }),
        "/cfg",
        // A workspace's package needs no walk of the build's links.
        () => {
          throw new Error("read links");
        },
        ["/d"],
      ).packages,
    ).toEqual({ sdk: { modules: ["a.ts"], policy: { network: NETWORK } } });
  });

  it("lists no workspace a negated pattern leaves out", () => {
    expect(() =>
      modulePolicies(
        ["/w/x/lib/a.ts"],
        tree({
          "/w": { workspaces: ["*/*", "!x/*"] },
          "/w/shell": {},
          "/w/x/lib": { name: "lib" },
        }),
        "/w/shell",
      ),
    ).toThrow("no workspace's package holds it");
  });

  // A link anywhere in the build, not only under vite's root, as `src/`.
  it("reads the links of the whole build", () => {
    expect(
      modulePolicies(
        ["/dots/theme.ts"],
        tree({ "/dots": { name: "dotfiles" }, "/home/cfg": {} }),
        "/home/cfg/src",
        (directory) =>
          directory === "/home/cfg"
            ? [{ directory: false, target: "/dots/theme.ts" }]
            : [],
      ).packages,
    ).toEqual({ ".": { modules: ["../../dots/theme.ts"], policy: {} } });
  });

  it("reads links only for a file outside the build", () => {
    expect(
      modulePolicies(["/w/a.ts"], tree({ "/w": {} }), "/w", () => {
        throw new Error("read links");
      }).packages,
    ).toEqual({ ".": { modules: ["a.ts"], policy: {} } });
  });

  it("fails on a file beside a linked file", () => {
    expect(() =>
      modulePolicies(
        ["/store/x/other.ts"],
        tree({ "/home/cfg": {} }),
        "/home/cfg",
        links([{ directory: false, target: "/store/x/domicile.tsx" }]),
      ),
    ).toThrow("no package owns /store/x/other.ts");
  });

  it("fails on a module outside the build that no package owns", () => {
    expect(() =>
      modulePolicies(["/elsewhere/loose.ts"], tree({}), "/w"),
    ).toThrow("no package owns /elsewhere/loose.ts");
  });

  // A copy of a package elsewhere could take its name and its grants.
  it("fails when two directories hold the same package with grants", () => {
    const a = { name: "a", version: "1.0.0" };
    expect(() =>
      modulePolicies(
        ["/w/a/a.js", "/w/x/a/a.js"],
        tree({ "/w/a": a, "/w/x/a": a }),
        "/w",
      ),
    ).toThrow("a@1.0.0 is in both /w/a and /w/x/a");
  });

  // Both copies get nothing, so they are one package.
  it("lists two copies of a dependency as one", () => {
    const dep = { name: "dep", version: "1.0.0" };
    expect(
      modulePolicies(
        ["/w/node_modules/dep/a.js", "/w/x/node_modules/dep/a.js"],
        tree({ "/w/node_modules/dep": dep, "/w/x/node_modules/dep": dep }),
        "/w",
      ).packages,
    ).toEqual({ "dep@1.0.0": { modules: ["a.js"], policy: {} } });
  });

  // `domicile-builder --package` builds an entry inside a dependency.
  it("reads no policy of a build inside a dependency", () => {
    expect(
      modulePolicies(
        ["/c/node_modules/s/src/index.tsx"],
        tree({
          "/c/node_modules/s": { name: "s", policy: { layer: "x", note: "y" } },
        }),
        "/c/node_modules/s/src",
      ).packages,
    ).toEqual({ s: { modules: ["src/index.tsx"], policy: {} } });
  });
});
