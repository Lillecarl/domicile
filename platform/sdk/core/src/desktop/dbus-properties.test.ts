import { describe, expect, it, mock } from "bun:test";
import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import { z } from "zod";

import type { DbusSignal, Listening, SystemError } from "../system";
import { Bus, Listened, SystemErrorKind } from "../system";
import type { Dbus } from "./dbus";
import type { Properties } from "./dbus-properties";
import { allProperties, variant, watchProperties } from "./dbus-properties";

describe("allProperties", () => {
  const of = {
    bus: Bus.System,
    destination: "org.example.Service",
    interface: "org.example.Thing",
    path: "/org/example/Thing",
  };
  const schema = z.object({ Level: variant(z.number()) });

  it("calls GetAll for the interface and reads its values", async () => {
    const call = mock<Dbus["call"]>(() =>
      Promise.resolve(
        Ok({
          body: [{ Level: { signature: "u", value: 3 } }],
          signature: "a{sv}",
        }),
      ),
    );
    const read = await allProperties({ call }, of, schema);
    expect(read).toEqual(Ok({ Level: 3 }));
    expect(call).toHaveBeenCalledWith({
      body: ["org.example.Thing"],
      bus: Bus.System,
      destination: "org.example.Service",
      interface: "org.freedesktop.DBus.Properties",
      member: "GetAll",
      path: "/org/example/Thing",
      signature: "s",
    });
  });

  it("throws on a reply that doesn't match the schema", async () => {
    const call = mock<Dbus["call"]>(() =>
      Promise.resolve(Ok({ body: [{ Level: "high" }], signature: "a{sv}" })),
    );
    await expect(allProperties({ call }, of, schema)).rejects.toThrow();
  });
});

describe("watchProperties", () => {
  const of = {
    bus: Bus.System,
    destination: "org.example.Service",
    interface: "org.example.Thing",
    path: "/org/example/Thing",
  };
  const level = (value: number) => ({ Level: { signature: "u", value } });
  const changed = (body: unknown[]): Listened<DbusSignal> =>
    Listened.Heard({
      body,
      interface: "org.freedesktop.DBus.Properties",
      member: "PropertiesChanged",
      path: of.path,
      sender: ":1.7",
      signature: "sa{sv}as",
    });

  /** A bus whose `GetAll`s answer `reads` in turn, and whose match hands over what `hear` sends. */
  const bus = (...reads: Result<object, SystemError>[]) => {
    const asked: string[] = [];
    const stops = { count: 0 };
    const { promise: heard, resolve } =
      Promise.withResolvers<
        ReadableStreamDefaultController<Listened<DbusSignal>>
      >();
    const dbus: Pick<Dbus, "call" | "match"> = {
      call: (call) => {
        asked.push(call.member);
        const read = reads.shift();
        if (read === undefined) {
          throw new Error("nothing left to read");
        }
        return Promise.resolve(
          read.map((properties) => ({
            body: [properties],
            signature: "a{sv}",
          })),
        );
      },
      match: (match) => {
        asked.push(match.member ?? "");
        return Promise.resolve(
          Ok({
            ended: Promise.resolve(Ok("stopped" as const)),
            items: new ReadableStream({ start: resolve }),
            stop: () => {
              stops.count += 1;
            },
          }),
        );
      },
    };
    const hear = async (listened: Listened<DbusSignal>) => {
      (await heard).enqueue(listened);
    };
    return { asked, dbus, hear, reads, stops };
  };

  const watching = (result: Result<Listening<Properties>, SystemError>) =>
    result.match({
      Err: (error) => {
        throw new Error(error.message);
      },
      Ok: (watch) => watch.items.getReader(),
    });

  it("listens before it reads, then gives what it read", async () => {
    const service = bus(Ok(level(1)));
    const reader = watching(await watchProperties(service.dbus, of));
    expect((await reader.read()).value).toEqual(level(1));
    expect(service.asked).toEqual(["PropertiesChanged", "GetAll"]);
  });

  it("folds in each change to its interface, and skips the others", async () => {
    const service = bus(
      Ok({ ...level(1), Name: { signature: "s", value: "a" } }),
    );
    const reader = watching(await watchProperties(service.dbus, of));
    await reader.read();

    await service.hear(changed(["org.example.Other", level(9), []]));
    await service.hear(changed([of.interface, level(2), []]));

    expect((await reader.read()).value).toEqual({
      ...level(2),
      Name: { signature: "s", value: "a" },
    });
  });

  it("reads again through `read` after a compositor restart", async () => {
    const service = bus(Ok(level(1)));
    const reads: string[] = [];
    const reader = watching(
      await watchProperties(service.dbus, of, () => {
        reads.push("read");
        return Promise.resolve(Ok(level(reads.length)));
      }),
    );
    await reader.read();

    await service.hear(Listened.Missed());

    expect((await reader.read()).value).toEqual(level(2));
    expect(reads).toEqual(["read", "read"]);
  });

  it("waits for the next compositor when a read after a restart is cut off", async () => {
    const service = bus(
      Ok(level(1)),
      Err({ kind: SystemErrorKind.CompositorGone, message: "gone" }),
      Ok(level(3)),
    );
    const reader = watching(await watchProperties(service.dbus, of));
    await reader.read();

    await service.hear(Listened.Missed());
    await service.hear(Listened.Missed());

    expect((await reader.read()).value).toEqual(level(3));
  });

  it("fails the items when a read after a restart fails", async () => {
    const service = bus(
      Ok(level(1)),
      Err({ kind: SystemErrorKind.Locked, message: "locked" }),
    );
    const reader = watching(await watchProperties(service.dbus, of));
    await reader.read();

    await service.hear(Listened.Missed());

    await expect(reader.read()).rejects.toEqual({
      kind: SystemErrorKind.Locked,
      message: "locked",
    });
  });

  it("stops listening and fails when the first read fails", async () => {
    const locked = { kind: SystemErrorKind.Locked, message: "locked" };
    const service = bus(Err(locked));
    expect(await watchProperties(service.dbus, of)).toEqual(Err(locked));
    expect(service.stops.count).toBe(1);
  });
});
