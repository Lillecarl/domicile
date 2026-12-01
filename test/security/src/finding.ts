/** A change the gate will not pass without a person's signed approval. */
export type Finding = {
  readonly path: string;
  readonly rule: string;
  readonly why: string;
  /**
   * Exactly what the finding judged, which an approval of it covers: the new
   * dependency names, the policy keys before and after, and so on. Without
   * one, the file's contents at the merge base and at the head.
   */
  readonly subject?: string;
};
