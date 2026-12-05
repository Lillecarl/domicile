import { useMemo, useState } from "react";

import { sharedWith } from "./structural-sharing";

/**
 * `value`, sharing every part equal to the last render's. See
 * {@link sharedWith}.
 */
export const useShared = <T>(value: T): T => {
  // A cache, so mutated in place, as `useStageScreens`'s is.
  const [last] = useState(() => new LastShared<T>());
  return useMemo(() => last.share(value), [last, value]);
};

/** The last value {@link useShared} returned. */
class LastShared<T> {
  #value: T | undefined;

  /** `value`, sharing every part equal to the last one, kept as the last. */
  share(value: T): T {
    const shared = sharedWith(this.#value, value);
    this.#value = shared;
    return shared;
  }
}
