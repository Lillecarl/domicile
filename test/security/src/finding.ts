/** A change the gate will not pass without a person's signed approval. */
export type Finding = {
  readonly path: string;
  readonly rule: string;
  readonly why: string;
};
