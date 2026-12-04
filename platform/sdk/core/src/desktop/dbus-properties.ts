// Reading a D-Bus object's properties: `Properties.GetAll`, the `v`s it
// answers with, and watching them change. Kept out of `./dbus` so the engine's layer, which bundles
// that, doesn't take zod's schemas with it.

import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import { z } from "zod";

import type {
  Bus,
  DbusSignal,
  Listened,
  Listening,
  SystemError,
} from "../system";
import { ListenedKind, SystemErrorKind } from "../system";
import type { Dbus } from "./dbus";

/** A `v`, as `domicile_host::dbus_json` writes it, read as its value. */
export const variant = <T>(value: z.ZodType<T>) =>
  z.object({ value }).transform(({ value: held }) => held);

/** The object whose properties to read, and which of its interfaces. */
export type PropertiesOf = {
  bus: Bus;
  destination: string;
  path: string;
  interface: string;
};

/**
 * `org.freedesktop.DBus.Properties.GetAll` on `of`, parsed with `schema`.
 * Throws when the reply doesn't match it: a service that breaks its own
 * interface is a bug to hear about.
 */
export const allProperties = async <T extends NonNullable<unknown>>(
  dbus: Pick<Dbus, "call">,
  { interface: interfaceName, ...of }: PropertiesOf,
  schema: z.ZodType<T>,
): Promise<Result<T, SystemError>> =>
  (
    await dbus.call({
      ...of,
      body: [interfaceName],
      interface: "org.freedesktop.DBus.Properties",
      member: "GetAll",
      signature: "s",
    })
  ).map(({ body }) => z.tuple([schema]).parse(body)[0]);

/** An object's properties by name, each still a `v`. */
export type Properties = Readonly<
  Record<string, { signature: string; value: unknown }>
>;

/** {@link Properties}, for {@link allProperties}. */
export const propertiesSchema: z.ZodType<Properties> = z.record(
  z.string(),
  z.object({ signature: z.string(), value: z.unknown() }),
);

const propertiesChangedSchema = z.tuple([
  z.string(),
  propertiesSchema,
  z.array(z.string()),
]);

/**
 * `of`'s properties now as the first item, then after each change to them:
 * the last read with each `PropertiesChanged` on `of`'s interface folded in.
 *
 * Listens before it reads, so no change is missed, and reads again after a
 * compositor restart. `read` does each read, `GetAll` unless given: a service
 * that ties something to the caller's bus connection, such as a claim, needs
 * it made again for the new compositor before the read. A read the next
 * restart cuts off waits for the restart after it; any other failed read
 * after a restart fails the items.
 */
export const watchProperties = async (
  dbus: Pick<Dbus, "call" | "match">,
  of: PropertiesOf,
  read: () => Promise<Result<Properties, SystemError>> = () =>
    allProperties(dbus, of, propertiesSchema),
): Promise<Result<Listening<Properties>, SystemError>> =>
  (
    await dbus.match({
      bus: of.bus,
      interface: "org.freedesktop.DBus.Properties",
      member: "PropertiesChanged",
      path: of.path,
      sender: of.destination,
    })
  ).andThenAsync(async (changes) =>
    (await read()).match({
      Err: (error) => {
        changes.stop();
        return Err(error);
      },
      Ok: (properties) =>
        Ok({
          ended: changes.ended,
          items: folded(changes.items, of.interface, properties, read),
          stop: changes.stop,
        }),
    }),
  );

/**
 * Each set of properties `heard` leads to, starting from `properties`. A
 * stream of its own rather than a `TransformStream`, which needs `heard` to
 * come from the same streams implementation.
 */
const folded = (
  heard: ReadableStream<Listened<DbusSignal>>,
  interfaceName: string,
  properties: Properties,
  read: () => Promise<Result<Properties, SystemError>>,
): ReadableStream<Properties> => {
  const reader = heard.getReader();
  const state = { current: properties };

  /** Whether `listened` settled this pull: it gave properties, or failed. */
  const settled = async (
    listened: Listened<DbusSignal>,
    controller: ReadableStreamDefaultController<Properties>,
  ): Promise<boolean> => {
    switch (listened.kind) {
      case ListenedKind.Heard: {
        const [changedInterface, changed] = propertiesChangedSchema.parse(
          listened.item.body,
        );
        if (changedInterface === interfaceName) {
          state.current = { ...state.current, ...changed };
          controller.enqueue(state.current);
          return true;
        } else {
          return false;
        }
      }
      case ListenedKind.Missed: {
        return (await read()).match({
          Err: (error) => {
            if (error.kind === SystemErrorKind.CompositorGone) {
              return false;
            } else {
              controller.error(error);
              return true;
            }
          },
          Ok: (reread) => {
            state.current = reread;
            controller.enqueue(state.current);
            return true;
          },
        });
      }
    }
  };

  /** Reads what was heard until it settles the pull, or closes. */
  const pull = async (
    controller: ReadableStreamDefaultController<Properties>,
  ): Promise<void> => {
    const next = await reader.read();
    if (next.done) {
      controller.close();
    } else if (!(await settled(next.value, controller))) {
      await pull(controller);
    }
  };

  return new ReadableStream<Properties>({
    cancel: (reason) => reader.cancel(reason),
    pull,
    start: (controller) => {
      controller.enqueue(state.current);
    },
  });
};
