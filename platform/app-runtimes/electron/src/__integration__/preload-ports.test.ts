// Message ports between an app and its page: the engine's own preload
// bootstrap on one side, the host's ports on the other, and the wire between.

import { describe, expect, it } from "bun:test";
import { z } from "zod";
import type { MessagePortMain } from "../electron/message-port-main.ts";
import { createPagePorts } from "../electron/message-port-main.ts";
import { portMessageFromWire } from "../electron/port-message-from-wire.ts";
import { runBootstrap } from "./preload-bootstrap.ts";

const WINDOW = 1;

/** What an app hears on a port. */
type Heard = { data: unknown; ports: MessagePortMain[] };

const ipcRendererSchema = z.object({
  postMessage: z.custom<
    (channel: string, message: unknown, ports: readonly MessagePort[]) => void
  >((value) => typeof value === "function"),
});

/** A page's end of each port, joined to an app's as the engine joins them. */
const appAndPage = async () => {
  const calls: { toPort?: (port: string, json: string) => void } = {};
  const posted: string[][] = [];
  const ports = createPagePorts((request) => {
    if (request.type === "port_post") {
      calls.toPort?.(request.port, JSON.stringify(request.data));
    }
  });
  const { electron, ...made } = await runBootstrap(null, {
    portPost: (port: string, json: string) => {
      ports.message(WINDOW, port, portMessageFromWire(JSON.parse(json)));
    },
    post: (_channel: string, _message: string, names: string[]) => {
      posted.push(names);
    },
  });
  calls.toPort = made.toPort;
  const { postMessage } = ipcRendererSchema.parse(electron.ipcRenderer);
  return {
    /** A port the page made, whose other end `app` is. */
    port: () => {
      const { port1: page, port2 } = new MessageChannel();
      postMessage("port", null, [port2]);
      const [app] = ports.take(WINDOW, posted.at(-1) ?? []);
      if (app === undefined) {
        throw new Error("the preload posted no port");
      }
      return { app, page };
    },
  };
};

/** The next message the app gets on `port`. */
const heardByApp = (port: MessagePortMain) =>
  new Promise<Heard>((resolve) => {
    port.once("message", resolve);
    port.start();
  });

/** The next message the page gets on `port`. */
const heardByPage = (port: MessagePort) =>
  new Promise<{ data: unknown; ports: readonly unknown[] }>((resolve) => {
    port.onmessage = ({ data, ports }) => resolve({ data, ports });
  });

/** Data in the form that names a message's ports. */
const lookalike = (names: unknown) => ({
  $domicileValue: ["message", ["hi", names]],
});

describe("a message on a port between an app and its page", () => {
  it("names no port when only its data does", async () => {
    const { port } = await appAndPage();
    const given = port();
    // The preload's own, which the page was never given: r2.
    const own = port();
    const first = heardByApp(given.app);

    given.page.postMessage(lookalike(["r2"]));

    const { data, ports } = await first;
    expect(data).toEqual(lookalike(["r2"]));
    expect(ports).toEqual([]);
    const next = heardByApp(own.app);
    own.page.postMessage("for the app");
    expect((await next).data).toBe("for the app");
  });

  it("reaches the page as data when the app's looks like one with ports", async () => {
    const { port } = await appAndPage();
    const { app, page } = port();
    const heard = heardByPage(page);

    app.postMessage(lookalike("not names"));

    const { data, ports } = await heard;
    expect(data).toEqual(lookalike("not names"));
    expect(ports).toHaveLength(0);
  });

  it("carries the ports sent with it, and what comes on them", async () => {
    const { port } = await appAndPage();
    const { app, page } = port();
    const first = heardByApp(app);
    const { port1, port2 } = new MessageChannel();

    page.postMessage({ take: port2 }, [port2]);

    const [through] = (await first).ports;
    const heard = heardByPage(port1);
    through?.postMessage(undefined);
    const { data, ports } = await heard;
    expect(data).toBeUndefined();
    expect(ports).toHaveLength(0);
  });
});
