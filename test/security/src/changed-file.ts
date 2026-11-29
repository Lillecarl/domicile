/** A file a pull request changes; `oldPath` is where a renamed file was. */
export type ChangedFile = {
  readonly oldPath?: string;
  readonly path: string;
};
