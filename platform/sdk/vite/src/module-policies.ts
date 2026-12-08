// What each package in a shell's bundle may use, for the runtime loader: every
// module of the bundle, by the package that owns it, and that package's
// grants. See docs/PACKAGE-POLICY.md#at-run-time.

import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

import type { Grants } from "@domicile-desktop/sdk/policy-schema";
import { grantsOf, policySchema } from "@domicile-desktop/sdk/policy-schema";
import type { Plugin } from "vite";
import { z } from "zod";

/** The modules of a bundle, by owner, as `policies.json` holds them. */
export type ModulePolicies = {
  /** The bundler's own modules, which no package owns and get nothing. */
  readonly generated: readonly string[];
  /**
   * Each package, by `name@version`: its modules and its grants. The build's
   * own files that no package names are `.`, with the build root's policy.
   */
  readonly packages: Readonly<
    Record<
      string,
      { readonly modules: readonly string[]; readonly policy: Grants }
    >
  >;
};

/** The `package.json` text in a directory, if it has one. */
export type ReadManifest = (directory: string) => string | undefined;

/** A link under the build, by the real path it leads to. */
export type Link = { readonly target: string; readonly directory: boolean };

/** The links under a directory, outside `node_modules`, links in links too. */
export type ReadLinks = (directory: string) => readonly Link[];

/**
 * The owner and grants of each of `moduleIds`, as a bundler names them.
 *
 * - A file under `node_modules` belongs to its dependency, which gets nothing,
 *   whatever its own policy says.
 * - The build is the nearest `package.json` at or above `root`'s real path.
 * - Every `package.json` is a package's, whether it names one or not, so a
 *   dependency can't leave its name out to pass as the package above it.
 * - A file in the build belongs to the nearest `package.json` above it. The
 *   build's own files get its policy's grants, keyed by its name or `.`.
 *   Another package's get its grants only if a trusted workspace (below)
 *   lists it, else nothing: it could be a dependency a package manager links
 *   in from a cache in the build. One that names no package is keyed by its
 *   path, as `./cache/x`.
 * - A file a link under the build leads to, such as a desk config's files
 *   linked into the nix store, is the build's as the link is: a linked file
 *   is `.`, and a file in a linked directory belongs to the nearest package
 *   in that directory, as in the build, or else `.`. Nothing above a link's
 *   target is read, so whatever package holds it there can't take it.
 * - Any other file belongs to the nearest package above it, with its grants,
 *   only if a trusted workspace lists that package: the `workspaces` of a
 *   `package.json` at or above the build, as a monorepo's, or of one of
 *   `workspaces`, as Domicile's own for the builder. Only these are read,
 *   never a manifest a module's own path leads to, so a dependency a package
 *   manager links in from its cache can't list itself.
 *
 * Throws on a module no package owns, or one that is no file.
 */
export const modulePolicies = (
  moduleIds: readonly string[],
  readManifest: ReadManifest,
  root: string,
  readLinks: ReadLinks = () => [],
  workspaces: readonly string[] = [],
): ModulePolicies => {
  const build = buildOf(root, readManifest, readLinks, workspaces);
  const generated: string[] = [];
  const packages = new Map<
    string,
    { dependency: boolean; root: string; modules: string[]; policy: Grants }
  >();
  for (const id of moduleIds) {
    if (id.startsWith("\0")) {
      generated.push(id);
      continue;
    }
    if (!path.isAbsolute(id)) {
      throw new Error(`${id} is neither a file nor the bundler's own`);
    }
    const file = id.replace(/\?.*$/u, "");
    const owner = ownerOf(file, readManifest, build);
    const known = packages.get(owner.key);
    if (
      known !== undefined &&
      known.root !== owner.root &&
      !(known.dependency && owner.dependency)
    ) {
      throw new Error(
        `${owner.key} is in both ${known.root} and ${owner.root}`,
      );
    }
    const entry = known ?? {
      dependency: owner.dependency,
      modules: [],
      policy: owner.policy,
      root: owner.root,
    };
    entry.modules.push(path.relative(owner.root, file));
    packages.set(owner.key, entry);
  }
  return {
    generated: generated.sort(),
    packages: Object.fromEntries(
      [...packages]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, { modules, policy }]) => [
          key,
          { modules: [...new Set(modules)].sort(), policy },
        ]),
    ),
  };
};

/** Writes `policies.json` beside the module: see {@link modulePolicies}. */
export const policiesFile = (
  readManifest: ReadManifest,
  readLinks: ReadLinks,
  workspaces: readonly string[],
): Plugin => {
  let root: string;
  return {
    configResolved(config) {
      // Vite names modules by their real paths, so the build is its root's.
      root = realpathSync(config.root);
    },
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).flatMap((output) =>
        output.type === "chunk" ? [output] : [],
      );
      // By real path, as a plugin may resolve a module through a link.
      const moduleIds = chunks.flatMap(({ moduleIds }) => moduleIds).map(real);
      this.emitFile({
        fileName: "policies.json",
        source: `${JSON.stringify(
          modulePolicies(
            moduleIds,
            readManifest,
            root,
            readLinks,
            workspaces.map((workspace) => realpathSync(workspace)),
          ),
          undefined,
          2,
        )}\n`,
        type: "asset",
      });
    },
    name: "domicile:policies-file",
  };
};

/** A module id's file by its real path, its query kept, if it is a file. */
const real = (id: string): string => {
  const [file = id, query] = id.split(/(?=\?)/u, 2);
  return path.isAbsolute(file) && existsSync(file)
    ? `${realpathSync(file)}${query ?? ""}`
    : id;
};

/** What this reads of a `package.json`. */
const MANIFEST = z.object({
  name: z.string().optional(),
  policy: policySchema(z).optional(),
  version: z.string().nullish(),
});

/**
 * What this reads of a dependency's `package.json`: its policy is never
 * read, so a dependency's grants can't fail the build or grant it anything.
 */
const DEPENDENCY = z.object({
  name: z.string().optional(),
  version: z.string().nullish(),
});

/**
 * A module's package: its key, its directory, its grants, and whether it is a
 * dependency, whose copies are one package since none gets anything.
 */
type Owner = {
  readonly dependency: boolean;
  readonly key: string;
  readonly root: string;
  readonly policy: Grants;
};

/** The build's directory, policy, and the links under it. */
type Build = {
  readonly root: string;
  readonly policy: Grants;
  /** Read only for a file outside the build, so most builds walk nothing. */
  readonly links: () => readonly Link[];
  /** The trusted workspaces: each root and its patterns. */
  readonly workspaces: readonly Workspace[];
};

/** A workspace's root and its `workspaces` patterns. */
type Workspace = {
  readonly root: string;
  readonly patterns: readonly string[];
};

/**
 * The nearest directory at or above `root` with a `package.json`, or `root`.
 * A build inside a dependency gets nothing, as the dependency does.
 */
const buildOf = (
  root: string,
  readManifest: ReadManifest,
  readLinks: ReadLinks,
  workspaces: readonly string[],
): Build => {
  const project = projectOf(root, readManifest) ?? root;
  let links: readonly Link[] | undefined;
  return {
    links: () => {
      links ??= readLinks(project);
      return links;
    },
    policy:
      dependencyOf(project) === undefined
        ? grantsOf(manifestIn(project, readManifest)?.policy ?? {})
        : {},
    root: project,
    workspaces: [...ancestors(project), ...workspaces].flatMap((directory) =>
      dependencyOf(directory) === undefined
        ? workspaceIn(directory, readManifest)
        : [],
    ),
  };
};

const projectOf = (
  directory: string,
  readManifest: ReadManifest,
): string | undefined => {
  const parent = path.dirname(directory);
  if (readManifest(directory) !== undefined) {
    return directory;
  } else if (parent === directory) {
    return undefined;
  } else {
    return projectOf(parent, readManifest);
  }
};

/** `file`'s package: see {@link modulePolicies}. */
const ownerOf = (
  file: string,
  readManifest: ReadManifest,
  build: Build,
): Owner => {
  const dependency = dependencyOf(file);
  if (dependency !== undefined) {
    const text = readManifest(dependency.root);
    if (text === undefined) {
      throw new Error(`${dependency.root} has no package.json`);
    }
    const { name, version } = DEPENDENCY.parse(JSON.parse(text));
    return {
      dependency: true,
      key: packageKey(name ?? dependency.folder, version),
      policy: {},
      root: dependency.root,
    };
  }
  // A workspace's package first, so most builds never walk their links.
  const workspace = isUnder(file, build.root)
    ? undefined
    : workspacePackageOf(file, readManifest, build);
  const within = workspace === undefined ? withinBuild(file, build) : undefined;
  if (workspace === undefined && within === undefined) {
    throw new Error(
      `no package owns ${file}: it is outside the build, and no workspace's package holds it`,
    );
  }
  const holder =
    workspace ??
    (within === undefined || within.stop === null
      ? undefined
      : packageAbove(path.dirname(file), readManifest, within.stop));
  if (holder === undefined || holder.root === build.root) {
    return {
      dependency: false,
      key:
        holder?.name === undefined
          ? "."
          : packageKey(holder.name, holder.version),
      policy: build.policy,
      root: build.root,
    };
  }
  return {
    dependency: false,
    // A `package.json` that names no package is still one, so a dependency
    // can't leave its name out to pass as the package above it.
    key:
      holder.name === undefined
        ? `./${path.relative(build.root, holder.root).split(path.sep).join("/")}`
        : packageKey(holder.name, holder.version),
    // Only a workspace's package is read: any other could be a dependency a
    // package manager links into the build from its cache.
    policy:
      holder.name !== undefined &&
      build.workspaces.some((workspace) => lists(workspace, holder.root))
        ? grantsOf(manifestIn(holder.root, readManifest)?.policy ?? {})
        : {},
    root: holder.root,
  };
};

/**
 * The workspace package holding `file`, outside the build: the nearest
 * package above it, if it is named and a workspace lists it.
 */
const workspacePackageOf = (
  file: string,
  readManifest: ReadManifest,
  build: Build,
): Package | undefined => {
  const holder = packageAbove(path.dirname(file), readManifest, undefined);
  return holder?.name !== undefined &&
    build.workspaces.some((workspace) => lists(workspace, holder.root))
    ? holder
    : undefined;
};

/** What this reads of a `package.json` to find the workspaces it lists. */
const WORKSPACES = z.object({
  workspaces: z
    .union([
      z.array(z.string()),
      z.object({ packages: z.array(z.string()).optional() }),
    ])
    .optional(),
});

/** `directory` and each directory above it. */
const ancestors = (directory: string): readonly string[] => {
  const parent = path.dirname(directory);
  return parent === directory ? [directory] : [directory, ...ancestors(parent)];
};

/** The workspace `directory`'s `package.json` declares, if any. */
const workspaceIn = (
  directory: string,
  readManifest: ReadManifest,
): readonly Workspace[] => {
  const text = readManifest(directory);
  const { workspaces } =
    text === undefined
      ? { workspaces: undefined }
      : WORKSPACES.parse(JSON.parse(text));
  const patterns = Array.isArray(workspaces)
    ? workspaces
    : (workspaces?.packages ?? []);
  return patterns.length === 0 ? [] : [{ patterns, root: directory }];
};

/** Whether `workspace` lists the package in `directory`. */
const lists = ({ patterns, root }: Workspace, directory: string): boolean => {
  if (!isUnder(directory, root)) {
    return false;
  }
  const relative = path.relative(root, directory).split(path.sep).join("/");
  // Bun lists no hidden directory as a workspace, though a glob matches it.
  if (relative.split("/").some((segment) => segment.startsWith("."))) {
    return false;
  }
  const matching = (negated: boolean) =>
    patterns.some(
      (pattern) =>
        pattern.startsWith("!") === negated &&
        path.matchesGlob(relative, negated ? pattern.slice(1) : pattern),
    );
  return matching(false) && !matching(true);
};

/**
 * Whether `file` is the build's, and if so where the search for a package
 * naming it stops: the build's root, a linked directory's target, or `null`,
 * no search, for a linked file.
 */
const withinBuild = (
  file: string,
  build: Build,
): { readonly stop: string | null } | undefined => {
  if (isUnder(file, build.root)) {
    return { stop: build.root };
  }
  const links = build.links();
  if (links.some(({ directory, target }) => !directory && target === file)) {
    return { stop: null };
  }
  const [nearest] = links
    .filter(({ directory, target }) => directory && isUnder(file, target))
    .map(({ target }) => target)
    .sort((a, b) => b.length - a.length);
  return nearest === undefined ? undefined : { stop: nearest };
};

const isUnder = (file: string, directory: string): boolean =>
  file.startsWith(
    directory.endsWith(path.sep) ? directory : `${directory}${path.sep}`,
  );

/**
 * The dependency `file` is in: the directory under its last `node_modules`,
 * with its folder's name (`@scope/name` for a scoped one).
 */
const dependencyOf = (
  file: string,
): { readonly root: string; readonly folder: string } | undefined => {
  const parts = file.split(path.sep);
  const at = parts.lastIndexOf("node_modules");
  const scoped = parts[at + 1]?.startsWith("@") === true;
  const folder = parts.slice(at + 1, at + (scoped ? 3 : 2));
  return at === -1
    ? undefined
    : {
        folder: folder.join("/"),
        root: parts.slice(0, at + 1 + folder.length).join(path.sep),
      };
};

/**
 * The nearest `package.json` from `directory` up, to `stop` when given, and
 * the package's name and version, if it names one.
 */
const packageAbove = (
  directory: string,
  readManifest: ReadManifest,
  stop: string | undefined,
): Package | undefined => {
  const text = readManifest(directory);
  const parent = path.dirname(directory);
  if (text !== undefined) {
    const { name, version } = DEPENDENCY.parse(JSON.parse(text));
    return { name, root: directory, version };
  } else if (directory === stop || parent === directory) {
    return undefined;
  } else {
    return packageAbove(parent, readManifest, stop);
  }
};

/** A `package.json`'s directory, and the name and version it gives. */
type Package = {
  readonly name: string | undefined;
  readonly root: string;
  readonly version: string | null | undefined;
};

/** The parsed manifest in `directory`, if it has one. */
const manifestIn = (
  directory: string,
  readManifest: ReadManifest,
): z.infer<typeof MANIFEST> | undefined => {
  const text = readManifest(directory);
  return text === undefined ? undefined : MANIFEST.parse(JSON.parse(text));
};

/** A package's key: `name@version`, or its name when it has no version. */
const packageKey = (
  name: string,
  version: string | null | undefined,
): string =>
  version === undefined || version === null ? name : `${name}@${version}`;
