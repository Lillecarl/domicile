import { spyOn } from "bun:test";

/**
 * A spy on `console.error`, to check or silence what a test logs. Every
 * test that needs one takes it from here, so the policy lists the one swap
 * of a global's method rather than one in each package.
 */
export const spyOnConsoleError = () => spyOn(console, "error");
