/**
 * The only files whose policy may list `exposesHost`, each holding only its
 * hand-offs: the Electron host's, which give each app its `process`, `fs`
 * and `Module`, and the sandbox's read of the host's globals for its
 * compartments' endowments. Anywhere else, host power handed on is refused
 * whatever the policy says.
 */
export const HOST_EXPOSERS: ReadonlySet<string> = new Set([
  "platform/app-runtimes/electron/src/host-hand-offs.ts",
  "platform/core/sandbox/src/host-globals.ts",
]);

/**
 * The only files that may import each of {@link HOST_EXPOSERS}: a hand-off
 * is the host's power, so importing one anywhere else is handing it on.
 * Changes to these are held for a signature (sensitive-paths.ts).
 */
export const HOST_EXPOSER_CALLERS: ReadonlyMap<
  string,
  ReadonlySet<string>
> = new Map([
  [
    "platform/app-runtimes/electron/src/host-hand-offs.ts",
    new Set([
      "platform/app-runtimes/electron/src/main.ts",
      "platform/app-runtimes/electron/src/utility-process-child.ts",
    ]),
  ],
  [
    "platform/core/sandbox/src/host-globals.ts",
    new Set(["platform/core/sandbox/src/run-graph.ts"]),
  ],
]);
