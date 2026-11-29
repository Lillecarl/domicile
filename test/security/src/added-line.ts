/** A line a pull request adds, and the file it is in. */
export type AddedLine = {
  readonly line: string;
  readonly path: string;
};
