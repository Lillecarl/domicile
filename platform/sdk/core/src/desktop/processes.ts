// Programs on the machine running the desktop, started by the compositor.
// See docs/SHELL-SYSTEM-ACCESS.md.

import type { DomicileHost } from "../domicile-host";
import type { System } from "./system-calls";

export type Processes = {
  /**
   * Run `argv` directly, with no shell, and talk to it over its streams.
   * `argv[0]` is looked up on `PATH`. Fails when it can't start; how it ends is
   * on the process.
   */
  spawn: System["spawn"];
  /**
   * Run `argv` as {@link Processes.spawn} does, and collect its output as text
   * once it ends. A program that fails is still an `Ok`: check its exit.
   */
  run: System["run"];
  /** Run `argv` on a terminal of its own, as a {@link System.terminal}. */
  terminal: System["terminal"];
  /**
   * Start `argv`, such as an application, and leave it running on its own.
   * `from` names where the launch started, such as `"launcher"`; the window
   * that answers it says so in its `launchedFrom`.
   */
  launch: (argv: readonly string[], from?: string) => void;
};

export const processes = (
  host: Pick<DomicileHost, "spawn">,
  calls: Pick<System, "run" | "spawn" | "terminal">,
): Processes => ({
  ...processCalls(calls),
  launch: (argv, from) => {
    if (from === undefined) {
      host.spawn(argv);
    } else {
      host.spawn(argv, from);
    }
  },
});

/** The calls that wait on a process, which an app module has too. */
export const processCalls = (
  calls: Pick<System, "run" | "spawn" | "terminal">,
): Omit<Processes, "launch"> => ({
  run: (argv, options) => calls.run(argv, options),
  spawn: (argv, options) => calls.spawn(argv, options),
  terminal: (argv, options) => calls.terminal(argv, options),
});
