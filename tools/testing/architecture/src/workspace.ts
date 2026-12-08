// Reads the repository's packages and what each depends on: Bun workspaces
// from their `package.json` and the files git tracks in them, Cargo
// workspace members from their `Cargo.toml`.

import { readFileSync } from "node:fs";
import path from "node:path";

import { parseSync } from "oxc-parser";

import { bunPackageDirectories, workspacesOf } from "./bun-packages";
import type { Edge, Kind } from "./layers";

/** A package, and where it is. */
export type Package = {
  readonly name: string;
  readonly directory: string;
};

/** The workspace packages a source file imports or re-exports, types
 * included, as a parser reads them: not a name in a string or comment.
 * `file` names the source's language by its extension. */
export const importedPackages = (file: string, source: string): string[] => {
  const { module } = parseSync(file, source);
  const requests = [
    ...module.staticImports.map((entry) => entry.moduleRequest.value),
    ...module.staticExports.flatMap((entry) =>
      entry.entries.flatMap((exported) =>
        exported.moduleRequest ? [exported.moduleRequest.value] : [],
      ),
    ),
    ...module.dynamicImports.map((entry) =>
      source.slice(entry.moduleRequest.start, entry.moduleRequest.end),
    ),
  ];
  return [
    ...new Set(
      requests.flatMap((request) => {
        const scoped =
          /^["'`]?(@domicile-desktop\/[a-z0-9-]+)(?:[/"'`]|$)/.exec(request);
        return scoped ? [scoped[1] as string] : [];
      }),
    ),
  ];
};

/** Whether `file`, relative to its package, is only for tests, stories or
 * tools rather than shipped. */
export const isDevFile = (file: string): boolean =>
  /(^|\/)(tests?|stories|e2e|scripts|fixtures|\.storybook)\//.test(file) ||
  /\.(test|spec|stories|story|fixture)\.[cm]?[jt]sx?$/.test(file) ||
  /(^|\/)(vite|vitest|playwright|next|biome)\.config\.[cm]?[jt]s$/.test(file);

type Manifest = {
  readonly name?: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
};

const keysOf = (record: Readonly<Record<string, string>> | undefined) =>
  Object.keys(record ?? {});

/**
 * The edges of a Bun package: its manifest's workspace dependencies, and
 * each file's imports, which must be among them.
 */
export const bunEdges = (
  name: string,
  directory: string,
  manifest: Manifest,
  files: readonly { readonly path: string; readonly source: string }[],
  workspace: ReadonlySet<string>,
): { edges: Edge[]; undeclared: string[] } => {
  const runtime = [
    ...keysOf(manifest.dependencies),
    ...keysOf(manifest.peerDependencies),
    ...keysOf(manifest.optionalDependencies),
  ];
  const dev = keysOf(manifest.devDependencies);
  const declared = new Set([...runtime, ...dev]);
  const fromManifest = (names: readonly string[], kind: Kind): Edge[] =>
    names
      .filter((to) => workspace.has(to))
      .map((to) => ({
        from: name,
        kind,
        to,
        where: `${directory}/package.json`,
      }));
  const undeclared: string[] = [];
  const fromFiles = files.flatMap((file) =>
    importedPackages(file.path, file.source)
      .filter((to) => to !== name && workspace.has(to))
      .flatMap((to): Edge[] => {
        if (!declared.has(to)) {
          undeclared.push(
            `${name} imports ${to} in ${directory}/${file.path}, which its package.json does not list`,
          );
        }
        return [
          {
            from: name,
            kind: isDevFile(file.path) ? "dev" : "runtime",
            to,
            where: `${directory}/${file.path}`,
          },
        ];
      }),
  );
  return {
    edges: [
      ...fromManifest(runtime, "runtime"),
      ...fromManifest(dev, "dev"),
      ...fromFiles,
    ],
    undeclared,
  };
};

type CargoManifest = {
  readonly package?: { readonly name?: string };
  readonly dependencies?: Readonly<Record<string, unknown>>;
  readonly "build-dependencies"?: Readonly<Record<string, unknown>>;
  readonly "dev-dependencies"?: Readonly<Record<string, unknown>>;
};

/** The edges of a Cargo crate: its workspace dependencies. Cargo refuses a
 * crate it does not list, so the manifest says all of them. */
export const cargoEdges = (
  name: string,
  manifest: CargoManifest,
  workspace: ReadonlySet<string>,
): Edge[] => {
  const of = (
    table: Readonly<Record<string, unknown>> | undefined,
    kind: Kind,
  ): Edge[] =>
    Object.keys(table ?? {})
      .filter((to) => workspace.has(to))
      .map((to) => ({ from: name, kind, to, where: "Cargo.toml" }));
  return [
    ...of(manifest.dependencies, "runtime"),
    ...of(manifest["build-dependencies"], "runtime"),
    ...of(manifest["dev-dependencies"], "dev"),
  ];
};

/** The repository's packages and their edges, read from `root`. */
export const readWorkspace = (
  root: string,
  tracked: readonly string[],
): {
  packages: Package[];
  edges: Edge[];
  undeclared: string[];
} => {
  const read = (file: string) => readFileSync(path.join(root, file), "utf8");
  const bunManifests = bunPackageDirectories(workspacesOf(root), tracked).map(
    (directory) => `${directory}/package.json`,
  );
  const cargo = Bun.TOML.parse(read("Cargo.toml")) as {
    workspace: { members: string[] };
  };
  const bun = bunManifests.map((file) => ({
    directory: path.dirname(file),
    manifest: JSON.parse(read(file)) as Manifest,
  }));
  const crates = cargo.workspace.members.map((directory) => ({
    directory,
    manifest: Bun.TOML.parse(read(`${directory}/Cargo.toml`)) as CargoManifest,
  }));
  // A crate's package.json, which holds its policy and dependencies on Bun
  // packages, makes it a Bun package too: one package, by its crate's name.
  const crateAt = new Map(
    crates.map(({ directory, manifest }) => [
      directory,
      manifest.package?.name ?? directory,
    ]),
  );
  const nameOf = new Map(
    bun.map(({ directory, manifest }) => [
      manifest.name ?? directory,
      crateAt.get(directory) ?? manifest.name ?? directory,
    ]),
  );
  const renamed = (edge: Edge): Edge => ({
    ...edge,
    from: nameOf.get(edge.from) ?? edge.from,
    to: nameOf.get(edge.to) ?? edge.to,
  });
  const packages: Package[] = [
    ...bun
      .filter(({ directory }) => !crateAt.has(directory))
      .map(({ directory, manifest }) => ({
        directory,
        name: manifest.name ?? directory,
      })),
    ...crates.map(({ directory, manifest }) => ({
      directory,
      name: manifest.package?.name ?? directory,
    })),
  ];
  const names = new Set([
    ...packages.map((pkg) => pkg.name),
    ...bun.map(({ directory, manifest }) => manifest.name ?? directory),
  ]);
  const sources = /\.(?:[cm]?[jt]sx?)$/;
  const fromBun = bun.map(({ directory, manifest }) => {
    const prefix = `${directory}/`;
    const files = tracked
      .filter((file) => file.startsWith(prefix) && sources.test(file))
      .map((file) => ({ path: file.slice(prefix.length), source: read(file) }));
    return bunEdges(
      manifest.name ?? directory,
      directory,
      manifest,
      files,
      names,
    );
  });
  return {
    edges: [
      ...fromBun.flatMap((result) => result.edges.map(renamed)),
      ...crates.flatMap(({ directory, manifest }) =>
        cargoEdges(manifest.package?.name ?? directory, manifest, names).map(
          (edge) => ({ ...edge, where: `${directory}/${edge.where}` }),
        ),
      ),
    ],
    packages,
    undeclared: fromBun.flatMap((result) => result.undeclared),
  };
};
