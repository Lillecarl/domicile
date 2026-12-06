/** A changed file's mode at `head`, from `git diff --raw`. */
export type FileMode = {
  readonly mode: string;
  readonly path: string;
};
