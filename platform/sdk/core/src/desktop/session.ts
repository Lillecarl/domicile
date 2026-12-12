// Idle and lock. See docs/SHELL-IDLE-AND-LOCK.md.

import type { DomicileHost } from "../domicile-host";
import type { On } from "./subscribe";
import { hostEvent, on } from "./subscribe";
import type { System } from "./system-calls";

export type SessionListeners = {
  idlechange: () => void;
  lockchange: () => void;
};

export type Session = {
  /** `undefined` until the compositor says. */
  readonly idle: boolean | undefined;
  /** `undefined` until the compositor says. */
  readonly locked: boolean | undefined;
  /** Lock the desk now; answered with `lockchange` once it shut. */
  lock: () => void;
  /**
   * Offer a passphrase at a locked desk; answered with `lockchange`, and
   * `locked` still true when it was refused. Clear a lock screen only once
   * `locked` is false, never on its own check.
   */
  unlock: (passphrase: string) => void;
  /**
   * Hear `true` once nobody has been at the desk for `seconds`, at least 1, and
   * `false` on the next input. Idle inhibitors hold it off as they hold off
   * blanking. Allowed while the desktop is locked.
   */
  idleAfter: System["idleAfter"];
  /**
   * As {@link Session.idleAfter}, `seconds` before the screens blank, to dim or
   * count down. Silent when the screens never blank, or blank sooner.
   */
  idleBeforeBlanking: System["idleBeforeBlanking"];
  /**
   * Hear what holds the desktop awake, at once and on each change: the app IDs
   * of the windows and applications whose idle inhibitors keep the screens from
   * blanking, to name with `apps.names`. The shell's own hold through the portal
   * is `"domicile"`. Allowed while the desktop is locked.
   */
  idleHolds: System["idleHolds"];
  /**
   * Hear why each passphrase sent with {@link Session.unlock} did not open the
   * desk. Every page listening hears every refusal.
   */
  unlockRefusals: System["unlockRefusals"];
  setLockReadouts: System["setLockReadouts"];
  on: On<SessionListeners>;
};

export type SessionHost = Pick<
  DomicileHost,
  | "addEventListener"
  | "idle"
  | "lock"
  | "locked"
  | "removeEventListener"
  | "unlock"
>;

export const session = (
  host: SessionHost,
  calls: Pick<
    System,
    | "idleAfter"
    | "idleBeforeBlanking"
    | "idleHolds"
    | "setLockReadouts"
    | "unlockRefusals"
  >,
): Session => ({
  get idle() {
    return host.idle ?? undefined;
  },
  idleAfter: (seconds) => calls.idleAfter(seconds),
  idleBeforeBlanking: (seconds) => calls.idleBeforeBlanking(seconds),
  idleHolds: () => calls.idleHolds(),
  lock: () => {
    host.lock();
  },
  get locked() {
    return host.locked ?? undefined;
  },
  on: on<SessionListeners>({
    idlechange: (listener) => hostEvent(host, "idlechanged", () => listener()),
    lockchange: (listener) =>
      hostEvent(host, "lockedchanged", () => listener()),
  }),
  setLockReadouts: (readouts) => calls.setLockReadouts(readouts),
  unlock: (passphrase) => {
    host.unlock(passphrase);
  },
  unlockRefusals: () => calls.unlockRefusals(),
});

/**
 * `start`, begun again each time the desktop unlocks.
 *
 * The compositor refuses most calls while the desktop is locked
 * (docs/LOCK.md), and a watch whose call was refused does not ask again.
 */
export const watchAcrossLocks =
  <T>(
    domicile: { readonly session: Pick<Session, "locked" | "on"> },
    start: (onValue: (value: T) => void) => () => void,
  ) =>
  (onValue: (value: T) => void): (() => void) => {
    const watch = { locked: false, stop: start(onValue) };
    const { session } = domicile;
    const changed = () => {
      // `undefined` until the compositor says.
      const { locked } = session;
      if (locked !== undefined) {
        if (watch.locked && !locked) {
          watch.stop();
          watch.stop = start(onValue);
        }
        watch.locked = locked;
      }
    };
    changed();
    const stopHearing = session.on("lockchange", changed);
    return () => {
      stopHearing();
      watch.stop();
    };
  };
