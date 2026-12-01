/** A line a pull request adds, and the file it is in. */
export type AddedLine = {
  readonly line: string;
  /** Its line number in the new file, when it came from a diff. */
  readonly number?: number;
  readonly path: string;
};
