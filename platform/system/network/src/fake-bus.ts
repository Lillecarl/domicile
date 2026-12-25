// The system bus for tests: method calls answered by the test, and signals
// the test sends, in the compositor's JSON.

import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import type {
  DbusBody,
  DbusCall,
  DbusMatch,
  DbusSignal,
  Listening,
  SystemError,
} from "@domicile-desktop/sdk/system";
import { Listened, SystemErrorKind } from "@domicile-desktop/sdk/system";

import type { Network } from "./network-state";

export const SERVICE_UNKNOWN: SystemError = {
  kind: SystemErrorKind.Dbus,
  message:
    "org.freedesktop.DBus.Error.ServiceUnknown: The name is not activatable",
};

/** Replies by object path. */
export type Objects = Map<string, Result<DbusBody, SystemError>>;

/** Replies by {@link callKey}. */
export type Replies = Map<string, Result<DbusBody, SystemError>>;

/**
 * A call's path, member, and its first argument when that is a string, such
 * as the interface `GetAll` reads: `"/a GetAll org.example"`.
 */
export const callKey = (call: DbusCall): string => {
  const [first] = call.body ?? [];
  return typeof first === "string"
    ? `${call.path} ${call.member} ${first}`
    : `${call.path} ${call.member}`;
};

/** Answers each call from `replies`, by its {@link callKey}. */
export const byKey =
  (replies: Replies) =>
  (call: DbusCall): Result<DbusBody, SystemError> => {
    const reply = replies.get(callKey(call));
    if (reply === undefined) {
      throw new Error(`test: no reply for ${callKey(call)}`);
    } else {
      return reply;
    }
  };

/** A method's empty reply. */
export const DONE: DbusBody = { body: [], signature: "" };

/** Answers each call from `objects`, by its path. */
export const byPath =
  (objects: Objects) =>
  (call: DbusCall): Result<DbusBody, SystemError> => {
    const reply = objects.get(call.path);
    if (reply === undefined) {
      throw new Error(`test: no object at ${call.path}`);
    } else {
      return reply;
    }
  };

/** The bus's `NameOwnerChanged`: a service stops and starts by `change`. */
const nameOwners = () => {
  const listeners = new Set<
    ReadableStreamDefaultController<Listened<DbusSignal>>
  >();
  return {
    /** Gives `name` to `owner`, or to nobody for `""`. */
    change: (name: string, owner: string) => {
      for (const listener of listeners) {
        listener.enqueue(
          Listened.Heard({
            body: [name, "", owner],
            interface: "org.freedesktop.DBus",
            member: "NameOwnerChanged",
            path: "/org/freedesktop/DBus",
            sender: "org.freedesktop.DBus",
            signature: "sss",
          }),
        );
      }
    },
    listen: (): Listening<Listened<DbusSignal>> => {
      const own: {
        controller?: ReadableStreamDefaultController<Listened<DbusSignal>>;
      } = {};
      return {
        ended: new Promise<never>(() => undefined),
        items: new ReadableStream<Listened<DbusSignal>>({
          start: (controller) => {
            own.controller = controller;
            listeners.add(controller);
          },
        }),
        stop: () => {
          if (
            own.controller !== undefined &&
            listeners.delete(own.controller)
          ) {
            own.controller.close();
          }
        },
      };
    },
  };
};

/** One match being listened to, for a test to send to and to end. */
type Heard = {
  controller: ReadableStreamDefaultController<Listened<DbusSignal>>;
  ended: (how: Result<"stopped", SystemError>) => void;
};

/**
 * The system bus as a library sees it: `answer` replies to each call, and the
 * test sends signals to the match. A match fails with `refused` when it is
 * given.
 */
export const fakeBus = (
  answer: (
    call: DbusCall,
  ) => Result<DbusBody, SystemError> | Promise<Result<DbusBody, SystemError>>,
  refused?: SystemError,
) => {
  const calls: DbusCall[] = [];
  const matches: DbusMatch[] = [];
  const owners = nameOwners();
  /** The match last listened to, once there is one. */
  const heard = Promise.withResolvers<Heard>();
  const state = { latest: heard.promise, stopped: 0 };
  /** Listens afresh, for each match has its own signals. */
  const listen = (): Listening<Listened<DbusSignal>> => {
    const ended = Promise.withResolvers<Result<"stopped", SystemError>>();
    const items = new ReadableStream<Listened<DbusSignal>>({
      start: (controller) => {
        const opened = { controller, ended: ended.resolve };
        heard.resolve(opened);
        state.latest = Promise.resolve(opened);
      },
    });
    const { latest } = state;
    return {
      ended: ended.promise,
      items,
      stop: () => {
        state.stopped += 1;
        latest
          .then(({ controller }) => {
            controller.close();
            ended.resolve(Ok("stopped"));
          })
          .catch(() => {
            /* the test fails on the missing report instead */
          });
      },
    };
  };
  return {
    break: async (error: SystemError) => {
      const { controller, ended } = await state.latest;
      controller.close();
      ended(Err(error));
    },
    calls,
    domicile: {
      dbus: {
        call: (call: DbusCall) => {
          calls.push(call);
          return Promise.resolve(answer(call));
        },
        match: (match: DbusMatch) => {
          if (match.member === "NameOwnerChanged") {
            return Promise.resolve(
              Ok<Listening<Listened<DbusSignal>>, SystemError>(owners.listen()),
            );
          }
          matches.push(match);
          return Promise.resolve(
            refused === undefined
              ? Ok<Listening<Listened<DbusSignal>>, SystemError>(listen())
              : Err<Listening<Listened<DbusSignal>>, SystemError>(refused),
          );
        },
      },
    },
    matches,
    /** Says the compositor restarted under the match. */
    miss: async () => {
      (await state.latest).controller.enqueue(Listened.Missed());
    },
    owners,
    send: async (signal: DbusSignal) => {
      (await state.latest).controller.enqueue(Listened.Heard(signal));
    },
    get stopped() {
      return state.stopped;
    },
  };
};

/** A `PropertiesChanged` signal from `path`. */
export const propertiesChanged = (
  path: string,
  interfaceName: string,
  changed: Record<string, unknown>,
): DbusSignal => ({
  body: [interfaceName, changed, []],
  interface: "org.freedesktop.DBus.Properties",
  member: "PropertiesChanged",
  path,
  sender: ":1.7",
  signature: "sa{sv}as",
});

/** The reports a watch makes, read one at a time. */
export const reports = <T extends NonNullable<unknown> = Network>() => {
  const queue: Result<T, SystemError>[] = [];
  const waiting: ((report: Result<T, SystemError>) => void)[] = [];
  return {
    next: (): Promise<Result<T, SystemError>> => {
      const report = queue.shift();
      return report === undefined
        ? new Promise((resolve) => {
            waiting.push(resolve);
          })
        : Promise.resolve(report);
    },
    on: (report: Result<T, SystemError>) => {
      const resolve = waiting.shift();
      if (resolve === undefined) {
        queue.push(report);
      } else {
        resolve(report);
      }
    },
    get pending() {
      return queue.length;
    },
  };
};
