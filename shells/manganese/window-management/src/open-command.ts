// How the launcher names a file it asks `xdg-open` to open (useWindows.ts).
//
// - The host returns paths relative to the home, and the compositor starts
//   every program in the home, so a relative path means the same to both.
// - It goes as `./path`, so a file named `-x` can't be read as an option.
// - The path is one argument of its own, never part of a command line, so a
//   file name like `; rm -rf ~` runs nothing.

/** `path` as an argument: absolute as it is, relative from the home. */
export const pathArgument = (path: string): string =>
  path.startsWith("/") ? path : `./${path}`;
