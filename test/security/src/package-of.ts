/**
 * Which package a file belongs to, and which files count as what a desktop
 * ships.
 */

/** Tests, stories, fixtures and benchmarks: run by CI, not shipped. */
export const NOT_SHIPPED =
  /(?:\.(?:test|spec|stories|fixture|bench)\.[a-z]+$|(?:^|\/)(?:tests?|__tests__|benches|fixtures|examples)\/|(?:^|\/)[a-z_]*unittest[a-z_]*\.cc$|_browsertest\.cc$)/u;

/** The website: it runs on visitors' browsers and Vercel, never on a desktop. */
export const NOT_DESKTOP = /^site\//u;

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
