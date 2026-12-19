// The Node options the host's own children start with, copied as the host
// starts and before the app's main runs: the app shares `process` and may
// change `process.execArgv` (apps clear it so their forks drop `--inspect`).

/**
 * The host's `--import=` options, the sandbox's loader among them, so each
 * child runs sandboxed as the host does. Nothing else: an inspector's option
 * would take the host's port, and one taking its value as the next argument
 * would leave that value as the child's script.
 */
export const HOST_NODE_ARGS: readonly string[] = Object.freeze(
  // Copied as plain strings, into an array of this file's own.
  Array.from(process.execArgv, String).filter((option) =>
    option.startsWith("--import="),
  ),
);

/**
 * What each child the host starts as itself needs in its environment: the
 * engine's program runs as Node only with ELECTRON_RUN_AS_NODE
 * (distro/electron-host), which it takes out of its own environment as it
 * starts, as Electron's main and utility processes run without it.
 */
export const HOST_NODE_ENV: Readonly<Record<string, string>> = Object.freeze({
  ELECTRON_RUN_AS_NODE: "1",
});
