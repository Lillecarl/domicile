/** A changed file's text before and after the change; absent on the side where the file does not exist. */
export type ChangedContent = {
  readonly after?: string;
  readonly before?: string;
  readonly path: string;
};
