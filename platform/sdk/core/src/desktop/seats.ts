// The agent seats: agents driving their own pointer and keyboard beside the
// user's. See docs/architecture/AGENT-SEATS.md.

import type { DomicileHost, DomicileSeat } from "../domicile-host";
import { memoizeLast } from "./memoize-last";
import type { On } from "./subscribe";
import { hostEvent, on } from "./subscribe";

/** An agent's seat. */
export type Seat = {
  /** `agent-<session>`; what {@link ClientWindow.heldBy} names. */
  readonly id: string;
  /** The agent's name, as it asked to be let in. */
  readonly name: string;
  /**
   * Where its pointer is, in desk coordinates (those of
   * `domicile.displays`); `undefined` before it first points.
   */
  readonly pointer: { readonly x: number; readonly y: number } | undefined;
  /** The window its keyboard is in. */
  readonly focused: string | undefined;
  /**
   * The windows it holds: every window its agent used, by its seat or by
   * ref, until the agent leaves, the window closes or the user uses it, but
   * those `taken` lists. One seat holds a window at most. Mark these as the
   * agent's.
   */
  readonly holds: readonly string[];
  /** The windows the user took from it, which it can't drive until given back. */
  readonly taken: readonly string[];
  /** The window it asks the user for, and why, until {@link Seats.answer}. */
  readonly asking:
    | { readonly window: string; readonly why: string }
    | undefined;
};

export type SeatsListeners = {
  /** A seat came, went, moved its pointer or focus, or a window was taken or given back. */
  change: () => void;
};

export type Seats = {
  /** Every agent seat; `undefined` until the compositor says. The user's own seat isn't listed. */
  readonly list: readonly Seat[] | undefined;
  /**
   * Take window `appId` from the agent holding it, as the user's click or key
   * in it does. The agent can't drive it until {@link Seats.giveBack}.
   */
  takeOver: (appId: string) => void;
  /** Let agents drive window `appId` again. */
  giveBack: (appId: string) => void;
  /**
   * Answer seat `seatId` asking for window `appId` ({@link Seat.asking}):
   * `handOver` lets it drive the window, as {@link Seats.giveBack} does one
   * the user took; move the user's keyboard off the window first. Otherwise
   * the user said not now.
   */
  answer: (seatId: string, appId: string, handOver: boolean) => void;
  on: On<SeatsListeners>;
};

export type SeatsHost = Pick<
  DomicileHost,
  | "addEventListener"
  | "answerAgent"
  | "giveBack"
  | "removeEventListener"
  | "seats"
  | "takeOver"
>;

export const seats = (host: SeatsHost): Seats => {
  const listOf = memoizeLast((list: readonly DomicileSeat[] | null) =>
    list?.map(seatOf),
  );
  return {
    answer: (seatId, appId, handOver) => {
      host.answerAgent(seatId, appId, handOver);
    },
    giveBack: (appId) => {
      host.giveBack(appId);
    },
    get list() {
      return listOf(host.seats);
    },
    on: on<SeatsListeners>({
      change: (listener) => hostEvent(host, "seatschanged", () => listener()),
    }),
    takeOver: (appId) => {
      host.takeOver(appId);
    },
  };
};

const seatOf = (seat: DomicileSeat): Seat => ({
  asking:
    seat.askingFor === null || seat.askingWhy === null
      ? undefined
      : { why: seat.askingWhy, window: seat.askingFor },
  focused: seat.focused ?? undefined,
  holds: seat.holds,
  id: seat.id,
  name: seat.name,
  pointer:
    seat.pointerX === null || seat.pointerY === null
      ? undefined
      : { x: seat.pointerX, y: seat.pointerY },
  taken: seat.taken,
});
