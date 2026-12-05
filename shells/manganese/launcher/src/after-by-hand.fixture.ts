// An `After` for tests: its waits are over only when the test says so.

import type { After } from "./after";

type Wait = { over: boolean; then: () => void };

/** An `After` whose waits end on `end()`, with a count of those started. */
export const afterByHand = () => {
  const waits: Wait[] = [];
  const after: After = (then) => {
    const wait = { over: false, then };
    waits.push(wait);
    return () => {
      wait.over = true;
    };
  };
  return {
    after,
    /** Ends every wait still under way. */
    end: () => {
      for (const wait of waits.filter(({ over }) => !over)) {
        wait.over = true;
        wait.then();
      }
    },
    /** How many waits have started, canceled or not. */
    started: () => waits.length,
  };
};
