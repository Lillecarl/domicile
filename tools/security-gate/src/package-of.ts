/**
 * Which package a file belongs to, and which files count as what a desktop
 * ships.
 */

/**
 * Tests, stories and their Storybook config, fixtures and benchmarks, the
 * repository's checks (tools/testing) and this gate: run by CI, not shipped.
 */
export const NOT_SHIPPED =
  /(?:\.(?:test|spec|stories|fixture|bench)\.[a-z]+$|(?:^|\/)(?:tests?|__tests__|benches|fixtures|examples|\.storybook)\/|^tools\/(?:testing|security-gate)\/|(?:^|\/)[a-z_]*unittest[a-z_]*\.cc$|_browsertest\.cc$)/u;

/**
 * The websites (the site and the work site): they run on visitors' browsers
 * and Vercel, never on a desktop.
 */
export const NOT_DESKTOP = /^(?:site|work)\//u;

/** Whether `path`'s uses, but eval, count for nothing: not shipped or not a desktop's. */
export const isUncounted = (path: string): boolean =>
  NOT_SHIPPED.test(path) || NOT_DESKTOP.test(path);

/**
 * The directories NOT_SHIPPED names only from the repository's root. A
 * package rooted above one of them reaches its files by its name and a
 * subpath (`@d/tools/testing/x`), which `reachesUncounted` reads relative to
 * the package, so that package counts as uncounted itself.
 */
const UNCOUNTED_FROM_ROOT = ["tools/testing", "tools/security-gate"];

/**
 * Whether the package rooted at `root` counts for nothing, or holds code
 * under it that counts for nothing and that its name reaches.
 */
export const holdsUncounted = (root: string): boolean =>
  root === "." ||
  root === "" ||
  isUncounted(`${root}/package.json`) ||
  UNCOUNTED_FROM_ROOT.some((directory) => directory.startsWith(`${root}/`));

/**
 * The names of the packages among `manifests` (each package.json's text by
 * its package's root) whose code counts for nothing: a test, fixture or
 * example package, or the website, or holds such code under it: a package
 * rooted above a directory in {@link UNCOUNTED_FROM_ROOT}. Bun links every
 * workspace package by name, declared as a dependency or not.
 */
export const uncountedPackagesOf = (
  manifests: Iterable<readonly [string, string]>,
  lock = "",
): Set<string> =>
  new Set([
    ...[...manifests].flatMap(([root, text]) => {
      if (!holdsUncounted(root)) {
        return [];
      }
      const { name } = JSON.parse(text) as { name?: unknown };
      return typeof name === "string" ? [name] : [];
    }),
    ...installedAsUncounted(lock),
  ]);

/**
 * The Rust names of the crates among `manifests` (each Cargo.toml's text by
 * its crate's root) whose code counts for nothing, as `holdsUncounted`
 * reads their roots: `[lib] name`, else `[package] name` with `-` as `_`. A
 * manifest that doesn't parse names nothing: cargo refuses it.
 */
export const uncountedCratesOf = (
  manifests: Iterable<readonly [string, string]>,
): Set<string> =>
  new Set(
    [...manifests].flatMap(([root, text]) => {
      if (!holdsUncounted(root)) {
        return [];
      }
      let manifest: unknown;
      try {
        manifest = Bun.TOML.parse(text);
      } catch {
        return [];
      }
      // Every `name` anywhere in it, so `[lib] name` in any spelling counts.
      const names: string[] = [];
      const walk = (value: unknown): void => {
        if (typeof value === "object" && value !== null) {
          for (const [key, inner] of Object.entries(value)) {
            if (key === "name" && typeof inner === "string") {
              names.push(inner.replaceAll("-", "_"));
            } else {
              walk(inner);
            }
          }
        }
      };
      walk(manifest);
      return names;
    }),
  );

/**
 * The names bun.lock (`lock`) installs a workspace package under whose code
 * counts for nothing. A dependency can name one under any alias
 * (`"innocent": "workspace:@d/test-x@*"`), and the lockfile's `packages` key
 * is that alias: `"innocent": ["@d/test-x@workspace:tests/x"]`. A key nested
 * under another package (`a/innocent`) is reached by its last name. A
 * lockfile that doesn't parse names none: `bun install --frozen-lockfile`
 * refuses it.
 */
const installedAsUncounted = (lock: string): string[] =>
  workspaceInstalls(lock).flatMap(({ installedAs, root }) =>
    holdsUncounted(root) ? [installedAs] : [],
  );

/** A bun.lock `packages` entry that installs one of the workspace's own packages. */
export type WorkspaceInstall = {
  /** The entry's key: where it's installed (`a/innocent`). */
  readonly key: string;
  /** The name code loads it by: the key's last name (`innocent`). */
  readonly installedAs: string;
  /** The package's own name, from its spec. */
  readonly name: string;
  /** The package's root (`tests/x`), or `.` for the repository's own (`root:`). */
  readonly root: string;
};

/**
 * Each bun.lock (`lock`) entry that installs a workspace package:
 * `"<key>": ["<name>@workspace:<root>"]`, or `"<name>@root:"` for the
 * repository's own package. A lockfile that doesn't parse has none.
 */
export const workspaceInstalls = (lock: string): WorkspaceInstall[] => {
  let packages: unknown;
  try {
    packages = (Bun.JSONC.parse(lock) as { packages?: unknown } | null)
      ?.packages;
  } catch {
    return [];
  }
  if (typeof packages !== "object" || packages === null) {
    return [];
  }
  return Object.entries(packages).flatMap(([key, entry]) => {
    const spec: unknown = Array.isArray(entry) ? entry[0] : undefined;
    if (typeof spec !== "string") {
      return [];
    }
    const at = spec.indexOf("@", spec.startsWith("@") ? 1 : 0);
    const version = at > 0 ? spec.slice(at + 1) : "";
    if (!version.startsWith("workspace:") && !version.startsWith("root:")) {
      return [];
    }
    const root = version.startsWith("root:")
      ? "."
      : version.slice("workspace:".length);
    const parts = key.split("/");
    const scoped = parts.length > 1 && parts.at(-2)?.startsWith("@") === true;
    return [
      {
        installedAs: parts.slice(scoped ? -2 : -1).join("/"),
        key,
        name: spec.slice(0, at),
        root,
      },
    ];
  });
};

/** A line that is only a comment: `//`, `#` in GN, or a block comment's `/*` or `*`. */
export const COMMENT = /^\s*(?:\/\/|\/\*|\*|#(?!include))/u;

/** The package a file belongs to: the nearest of `roots` above it, or `.` for none. */
export const packageOf = (path: string, roots: readonly string[]): string =>
  roots
    .filter((root) => path.startsWith(`${root}/`))
    .reduce(
      (nearest, root) => (root.length > nearest.length ? root : nearest),
      ".",
    );

/** `path`'s path from the root of its package, `root`. */
export const inPackage = (path: string, root: string): string =>
  root === "." ? path : path.slice(root.length + 1);
