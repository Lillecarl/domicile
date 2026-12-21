// Casting to TVs for a shell: the TVs each backend finds, and the casts the
// user started. See docs/CASTING-TO-TVS.md.
//
// A backend sends a picture it asks the ScreenCast portal for. To extend the
// desk, the shell adds a virtual monitor and answers that request with it
// itself; to cast something else, the share picker asks, titled for the TV.

import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";

import type { Displays } from "./desktop/displays";
import type { GoogleCast } from "./desktop/google-cast";
import type { CastSource, PortalAnswer, PortalRequest } from "./portal";
import { PortalAnswer as Answer, CastSourceKind, PortalKind } from "./portal";
import type { VirtualMonitorMode } from "./system";

/** A TV a backend found. */
export type CastTarget = {
  /** Its id within its backend. */
  id: string;
  /** What the TV calls itself. */
  name: string;
  /**
   * Why it cannot be cast to now, such as "Needs Wi-Fi Direct", or
   * `undefined` when it can.
   */
  unreachable: string | undefined;
  /** The mode it shows best, which an extended desk takes. */
  mode: Omit<VirtualMonitorMode, "name">;
};

/** A picture going to a TV. */
export type Sending = {
  stop: () => void;
  /** Settles once it stopped, whoever stopped it. */
  ended: Promise<void>;
};

/** Something that sends to TVs: the engine's Google Cast, or Miracast. */
export type CastBackend = {
  /**
   * The app id its ScreenCast portal requests carry, or `undefined` when it
   * is not known: then a cast claims the next request from any app.
   */
  appId: string | undefined;
  /**
   * Whether it captures an extended desk's monitor itself when `send` names
   * it, and asks the ScreenCast portal nothing.
   */
  capturesOutput: boolean;
  /** Calls `listener` with every TV it finds now, and on each change. */
  watchTargets: (
    listener: (targets: readonly CastTarget[]) => void,
  ) => () => void;
  /**
   * Starts sending to the TV `targetId`, asking the ScreenCast portal for the
   * picture, or capturing monitor `output` when the backend
   * {@link CastBackend.capturesOutput}. `Err` says why the TV refused, or why
   * the backend cannot send as `options` asks, in words to show.
   */
  send: (
    targetId: string,
    options: Required<CastOptions>,
    output?: string,
  ) => Promise<Result<Sending, string>>;
};

export enum CastMode {
  /** The TV becomes a monitor the desk extends onto. */
  Extend,
  /** The share picker asks what to show. */
  Pick,
}

/** How a cast sends. */
export type CastOptions = {
  /**
   * Whether it carries no sound, such as while the room hears the desk on a
   * speaker of its own. A cast that is not silent carries every app's.
   */
  silent?: boolean;
};

/** A running cast. */
export type Cast = {
  backend: CastBackend;
  target: CastTarget;
  mode: CastMode;
  /** Whether it carries no sound; see {@link CastOptions.silent}. */
  silent: boolean;
  stop: () => void;
};

export enum CastClaimKind {
  /** Answer it with `answer`, showing nothing. */
  Answered,
  /** Show the share picker, titled for the TV `to`. */
  Pick,
}

/** What the shell does with a ScreenCast request a cast asked for. */
export type CastClaim =
  | { kind: CastClaimKind.Answered; answer: PortalAnswer }
  /** The picker answers with `silent` as `PortalAnswer.ScreenCast` takes it. */
  | { kind: CastClaimKind.Pick; to: string; silent: boolean };

/** The casts on a desktop. */
export type Casting = {
  /** Casts to `target` from `backend`, once the TV takes it. */
  start: (
    backend: CastBackend,
    target: CastTarget,
    mode: CastMode,
    options?: CastOptions,
  ) => Promise<Result<Cast, string>>;
  /** Calls `listener` with every running cast now, and on each change. */
  watch: (listener: (casts: readonly Cast[]) => void) => () => void;
};

/** What {@link casting} needs of the desktop. */
export type CastDesktop = {
  readonly displays: Pick<Displays, "addVirtual" | "list" | "on">;
};

/** A ScreenCast request a started cast waits on. */
type Waiting = {
  appId: string | undefined;
  claim: (
    request: Extract<PortalRequest, { kind: PortalKind.ScreenCast }>,
  ) => CastClaim;
  /**
   * Whether the cast answers one repeated request, from the application whose
   * request it claimed first. Chromium's mirroring asks the portal a second
   * time within a second of the first, and ends the cast when that request is
   * refused.
   */
  again: boolean;
  /** The application whose request the cast claimed first, once it has. */
  claimedFor?: { appId: string };
};

/** One desktop's casts and the requests they wait on. */
type Desk = Casting & { awaited: Waiting[] };

const desks = new WeakMap<object, Desk>();

/**
 * The casts on `domicile`. Every caller with the same desktop shares them, so
 * the bar and the portal dialogs see the same casts. `monitors`, for tests,
 * is the first caller's.
 */
export const casting = (
  domicile: CastDesktop,
  monitors: Pick<Displays, "addVirtual"> = domicile.displays,
): Casting => {
  const known = desks.get(domicile);
  if (known === undefined) {
    const desk = deskOf(domicile, monitors);
    desks.set(domicile, desk);
    return desk;
  } else {
    return known;
  }
};

/**
 * What the shell does with `request` on `domicile`: `undefined` when no cast
 * asked for it, so it is an application's. A cast that has not had a request
 * claims it first. Otherwise an extending cast answers one repeated request
 * from the application it answered first, if it is the only cast waiting on
 * that application.
 */
export const claimCastRequest = (
  domicile: object,
  request: PortalRequest,
): CastClaim | undefined => {
  const desk = desks.get(domicile);
  if (desk === undefined || request.kind !== PortalKind.ScreenCast) {
    return undefined;
  }
  const first = desk.awaited.find(
    (awaited) =>
      awaited.claimedFor === undefined &&
      (awaited.appId === undefined || awaited.appId === request.appId),
  );
  if (first !== undefined) {
    if (first.again) {
      first.claimedFor = { appId: request.appId };
    } else {
      desk.awaited.splice(desk.awaited.indexOf(first), 1);
    }
    return first.claim(request);
  }
  const repeating = desk.awaited.filter(
    (awaited) => awaited.claimedFor?.appId === request.appId,
  );
  const [again, ...others] = repeating;
  if (again === undefined || others.length > 0) {
    return undefined;
  }
  desk.awaited.splice(desk.awaited.indexOf(again), 1);
  return again.claim(request);
};

/**
 * The mode an extended desk takes on a Google Cast TV: the Cast mirroring
 * service sends at most 1080p.
 */
const GOOGLE_CAST_MODE = { height: 1080, refreshMhz: 60_000, width: 1920 };

/**
 * The engine's Google Cast, as a backend: `domicile.googleCast`. An extended
 * desk takes `mode` on each TV; a smaller one costs less to encode, which a
 * host without a hardware encoder needs.
 */
export const engineCast = (
  cast: GoogleCast,
  mode: CastTarget["mode"] = GOOGLE_CAST_MODE,
): CastBackend => ({
  // The browser's own capture asks the portal, under an app id it does not
  // choose.
  appId: undefined,
  // The engine captures a named display on the GPU, through viz.
  capturesOutput: true,
  send: async (targetId, options, output) =>
    (await cast.cast(targetId, { ...options, output })).map((route) =>
      sendingTo(cast, route),
    ),
  watchTargets: (listener) => {
    const send = () => {
      listener(
        cast.receivers.map(({ id, name }) => ({
          id,
          mode,
          name,
          unreachable: undefined,
        })),
      );
    };
    const unsubscribe = cast.on("change", send);
    send();
    return unsubscribe;
  },
});

/**
 * Route `route` from {@link engineCast}. The list can name it before or after
 * the cast resolves, so it ends when a list without it follows one with it,
 * or follows a stop.
 */
const sendingTo = (cast: GoogleCast, route: string): Sending => {
  const listed = () => cast.receivers.some((tv) => tv.route === route);
  const { promise: ended, resolve } = Promise.withResolvers<void>();
  const seen = { stopped: false, value: listed() };
  const unsubscribe = cast.on("change", () => {
    if (listed()) {
      seen.value = true;
    } else if (seen.value || seen.stopped) {
      unsubscribe();
      resolve();
    }
  });
  return {
    ended,
    stop: () => {
      seen.stopped = true;
      cast.stop(route);
    },
  };
};

const deskOf = (
  domicile: CastDesktop,
  monitors: Pick<Displays, "addVirtual">,
): Desk => {
  const awaited: Waiting[] = [];
  let casts: readonly Cast[] = [];
  const listeners = new Set<(casts: readonly Cast[]) => void>();
  const set = (next: readonly Cast[]) => {
    casts = next;
    for (const listener of listeners) {
      listener(casts);
    }
  };
  const forget = (waiting: Waiting) => {
    const index = awaited.indexOf(waiting);
    if (index !== -1) {
      awaited.splice(index, 1);
    }
  };

  /** Sends `target` what `waiting` answers, then lists the cast. */
  const send = async (
    backend: CastBackend,
    target: CastTarget,
    mode: CastMode,
    silent: boolean,
    waiting: Waiting,
    done: () => void,
    output?: string,
  ): Promise<Result<Cast, string>> => {
    // A backend that captures the monitor itself makes no portal request,
    // and a claim left waiting would answer another app's.
    const claims = output === undefined || !backend.capturesOutput;
    if (claims) {
      awaited.push(waiting);
    }
    const sent = await backend.send(target.id, { silent }, output);
    return sent.match({
      Err: (refused) => {
        forget(waiting);
        done();
        return Err(refused);
      },
      Ok: (sending) => {
        const cast: Cast = {
          backend,
          mode,
          silent,
          stop: sending.stop,
          target,
        };
        set([...casts, cast]);
        void sending.ended.then(() => {
          forget(waiting);
          done();
          set(casts.filter((running) => running !== cast));
        });
        return Ok(cast);
      },
    });
  };

  return {
    awaited,
    start: async (backend, target, mode, { silent = false } = {}) => {
      switch (mode) {
        case CastMode.Pick: {
          return send(
            backend,
            target,
            mode,
            silent,
            {
              again: false,
              appId: backend.appId,
              claim: () => ({
                kind: CastClaimKind.Pick,
                silent,
                to: target.name,
              }),
            },
            () => undefined,
          );
        }
        case CastMode.Extend: {
          const added = await monitors.addVirtual({
            ...target.mode,
            name: target.name,
          });
          return added
            .mapErr((error) => error.message)
            .andThenAsync(async (monitor) => {
              if (!(await shown(domicile, monitor.output, monitor.ended))) {
                return Err(`${target.name} went away before it was shown`);
              }
              const started = await send(
                backend,
                target,
                mode,
                silent,
                {
                  again: true,
                  appId: backend.appId,
                  claim: (request) =>
                    answerWith(request.body.sources, monitor.output, silent),
                },
                monitor.remove,
                monitor.output,
              );
              // The monitor went with its compositor: stop sending it.
              void monitor.ended.then((ended) => {
                if (ended.isErr()) {
                  started.match({
                    Err: () => undefined,
                    Ok: (cast) => {
                      cast.stop();
                    },
                  });
                }
              });
              return started;
            });
        }
      }
    },
    watch: (listener) => {
      listeners.add(listener);
      listener(casts);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/**
 * The monitor `output` among `sources`, `silent` or not, or a cancel when it
 * is not one.
 */
const answerWith = (
  sources: readonly CastSource[],
  output: string,
  silent: boolean,
): CastClaim => {
  const source = sources.find(
    (offered) =>
      offered.kind === CastSourceKind.Monitor && offered.name === output,
  );
  return {
    answer:
      source === undefined
        ? Answer.Canceled()
        : Answer.ScreenCast([source], undefined, silent),
    kind: CastClaimKind.Answered,
  };
};

/**
 * Whether `output` is among the desktop's displays, now or once the compositor
 * says so, rather than `ended` first.
 */
const shown = (
  { displays }: CastDesktop,
  output: string,
  ended: Promise<unknown>,
): Promise<boolean> =>
  new Promise((resolve) => {
    const check = () => {
      if (displays.list?.some((display) => display.name === output)) {
        stop();
        resolve(true);
      }
    };
    const stop = displays.on("change", check);
    void ended.then(() => {
      stop();
      resolve(false);
    });
    check();
  });
