/**
 * Which package a file belongs to, and which files count as what a desktop
 * ships.
 */

/** Tests, stories and their Storybook config, fixtures and benchmarks: run by CI, not shipped. */
export const NOT_SHIPPED =
  /(?:\.(?:test|spec|stories|fixture|bench)\.[a-z]+$|(?:^|\/)(?:tests?|__tests__|benches|fixtures|examples|\.storybook)\/|(?:^|\/)[a-z_]*unittest[a-z_]*\.cc$|_browsertest\.cc$)/u;

/** The website: it runs on visitors' browsers and Vercel, never on a desktop. */
export const NOT_DESKTOP = /^site\//u;

/** Whether `path`'s uses, but eval, count for nothing: not shipped or not a desktop's. */
export const isUncounted = (path: string): boolean =>
  NOT_SHIPPED.test(path) || NOT_DESKTOP.test(path);

/**
 * The names of the packages among `manifests` (each package.json's text by
 * its package's root) whose code counts for nothing: a test, fixture or
 * example package, or the website. Bun links every workspace package by
 * name, declared as a dependency or not.
 */
export const uncountedPackagesOf = (
  manifests: Iterable<readonly [string, string]>,
): Set<string> =>
  new Set(
    [...manifests].flatMap(([root, text]) => {
      if (!isUncounted(`${root}/package.json`)) {
        return [];
      }
      const { name } = JSON.parse(text) as { name?: unknown };
      return typeof name === "string" ? [name] : [];
    }),
  );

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
