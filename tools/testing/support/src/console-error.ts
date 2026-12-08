import { spyOn } from "bun:test";

/**
 * What `console.error` calls: the original, or a test's spy on `logs.error`,
 * which `mock.restore()` and `mockRestore()` put back as `spyOn` does.
 */
const logs = {
  // biome-ignore lint/suspicious/noConsole: the original, which a spy calls on
  error: console.error,
};

/** `console.error` in place of the original: whatever `logs.error` is. */
function error(...data: unknown[]) {
  logs.error(...data);
}

// Swapped once, here, so a test's spy needs no handle on `console` itself.
console.error = error;

/**
 * A spy on `console.error`, to check or silence what a test logs: it calls
 * the original unless given another implementation. Every test that needs
 * one takes it from here, so the policy lists the one swap of a global's
 * method rather than one in each package.
 */
export const spyOnConsoleError = () => spyOn(logs, "error");
