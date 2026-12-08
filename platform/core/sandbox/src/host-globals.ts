// The sandbox's one hand-off of host power: the host's globals, read by name
// for the compartments' endowments (endowments.ts), which check each one a
// policy names and hand on only those that reach nothing as they are. Each
// export names what it reads itself and takes nothing, so its text here is
// what the gate pins. The security gate lets no other file of the sandbox
// hand host power on, lets only run-graph.ts import this one, and holds
// these files and endowments.ts for a signature.

/** What `ses` adds to the global object for the code that starts compartments. */
const SES_GLOBALS = ["assert", "harden", "lockdown", "repairIntrinsics"];

/**
 * What the sandbox's own modules add to the global object: zod's config,
 * which the graph's schema made. A compartment's zod makes its own.
 */
const SANDBOX_GLOBALS = ["__zod_globalConfig"];

/** The globals Bun adds to the language's, which a compartment starts without. */
export const captureHostGlobals = (): Record<string, unknown> => {
  const own = new Set([
    // biome-ignore lint/correctness/noUndeclaredVariables: a global of ses, which run-graph.ts imports first
    ...Object.getOwnPropertyNames(new Compartment().globalThis),
    ...SES_GLOBALS,
    ...SANDBOX_GLOBALS,
  ]);
  return Object.fromEntries(
    Object.getOwnPropertyNames(globalThis)
      .filter((name) => !own.has(name))
      .map((name) => [name, Reflect.get(globalThis, name)]),
  );
};

/**
 * The start compartment's globals that tell the time and draw random numbers,
 * which a new compartment's throw. Taken after lockdown, which hardens them
 * (it replaces `Date`).
 */
export const clockGlobals = (): Record<string, unknown> =>
  Object.fromEntries(
    ["Date", "Math"].map((name) => [name, Reflect.get(globalThis, name)]),
  );
