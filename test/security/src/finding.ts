/** Something the gate found in a change, at one path. */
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

/**
 * What the gate finds in a change. A `held` finding is a change to the
 * security policy, or to what enforces it: it passes with a person's signed
 * approval. A `refused` one is code that does what its package's policy does
 * not allow, or that no policy may allow: no signature passes it, only a fix
 * to the code or a signed change to the policy.
 */
export type Findings = {
  readonly held: readonly Finding[];
  readonly refused: readonly Finding[];
};
