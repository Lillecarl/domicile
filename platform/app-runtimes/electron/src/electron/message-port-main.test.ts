import { describe, expect, it } from "bun:test";
import type {
  LinkedPortRequest,
  MessagePortMain,
  PortRequest,
} from "./message-port-main.ts";
import {
  createLinkedPorts,
  createPagePorts,
  MessageChannelMain,
} from "./message-port-main.ts";

/** Resolves with the data of the next message on `port`. */
const nextMessage = (port: MessagePortMain) =>
  new Promise<unknown>((resolve) => {
    port.once("message", (event: { data: unknown }) => resolve(event.data));
  });

/** The message that names given ports to a page, as the app sends it. */
type Carried = { type: "carry"; window: number; ports: string[] };

const pagePorts = () => {
  const sent: (PortRequest | Carried)[] = [];
  const ports = createPagePorts((request) => sent.push(request));
  /** Gives `given` to window `window`'s page, recording the carrying message. */
  const give = (window: number, given: readonly MessagePortMain[]) => {
    let named: string[] = [];
    ports.give(window, given, (names) => {
      named = names;
      sent.push({ ports: names, type: "carry", window });
    });
    return named;
  };
  return { give, ports, sent };
};

describe(MessageChannelMain, () => {
  it("carries a message to the other end once it starts", async () => {
    const { port1, port2 } = new MessageChannelMain();
    port1.postMessage({ n: 1 });
    const message = nextMessage(port2);

    port2.start();

    expect(await message).toEqual({ n: 1 });
  });

  it("tells the other end when one closes, and carries nothing after", () => {
    const { port1, port2 } = new MessageChannelMain();
    const heard: string[] = [];
    port2.on("close", () => heard.push("close"));
    port2.on("message", () => heard.push("message"));
    port2.start();

    port1.close();
    port1.postMessage(1);

    expect(heard).toEqual(["close"]);
  });
});

describe(createPagePorts, () => {
  it("names a port given to a page and carries its partner's messages there", () => {
    const { give, sent } = pagePorts();
    const { port1, port2 } = new MessageChannelMain();

    const names = give(2, [port2]);
    port1.postMessage({ a: [1, undefined] });
    port1.close();

    expect(names).toEqual(["m1"]);
    expect(sent).toEqual([
      { ports: ["m1"], type: "carry", window: 2 },
      { data: { a: [1, null] }, port: "m1", type: "port_post", window: 2 },
      { port: "m1", type: "port_close", window: 2 },
    ]);
  });

  it("carries bytes to a page beside the JSON", () => {
    const { give, sent } = pagePorts();
    const { port1, port2 } = new MessageChannelMain();

    give(2, [port2]);
    port1.postMessage({ bytes: Buffer.from([1, 2, 255]) });

    expect(sent).toEqual([
      { ports: ["m1"], type: "carry", window: 2 },
      {
        data: { bytes: { $domicileBytes: "AQL/" } },
        port: "m1",
        type: "port_post",
        window: 2,
      },
    ]);
  });

  it("gives a port to a page once", () => {
    const { give } = pagePorts();
    const { port2 } = new MessageChannelMain();
    give(2, [port2]);

    expect(() => give(2, [port2])).toThrow(
      "a MessagePortMain goes elsewhere once, from its MessageChannelMain",
    );
  });

  it("relays between where each end of a channel went, when both go elsewhere", () => {
    // As VSCodium starts its extension host: one end to the window, the
    // other to the extension host.
    const { give, ports, sent } = pagePorts();
    const { port1, port2 } = new MessageChannelMain();
    give(2, [port1]);
    // What the window sends before the other end has gone anywhere waits.
    ports.message(2, "m1", "early");
    give(3, [port2]);
    ports.message(3, "m2", "back");
    ports.closed(2, "m1");

    // Each after the message that names its port there.
    expect(sent).toEqual([
      { ports: ["m1"], type: "carry", window: 2 },
      { ports: ["m2"], type: "carry", window: 3 },
      { data: "early", port: "m2", type: "port_post", window: 3 },
      { data: "back", port: "m1", type: "port_post", window: 2 },
      { port: "m2", type: "port_close", window: 3 },
    ]);
  });

  it("carries a close from where the second end went back to the first", () => {
    const { give, ports, sent } = pagePorts();
    const { port1, port2 } = new MessageChannelMain();
    give(2, [port1]);
    give(3, [port2]);
    ports.closed(3, "m2");

    expect(sent).toEqual([
      { ports: ["m1"], type: "carry", window: 2 },
      { ports: ["m2"], type: "carry", window: 3 },
      { port: "m1", type: "port_close", window: 2 },
    ]);
  });

  it("closes the second end at once where it went, when the first already closed", () => {
    const { give, ports, sent } = pagePorts();
    const { port1, port2 } = new MessageChannelMain();
    give(2, [port1]);
    ports.gone(2);
    give(3, [port2]);

    expect(sent).toEqual([
      { ports: ["m1"], type: "carry", window: 2 },
      { ports: ["m2"], type: "carry", window: 3 },
      { port: "m2", type: "port_close", window: 3 },
    ]);
  });

  it("leaves the second end carrying nothing here once it went elsewhere", () => {
    const { give, ports, sent } = pagePorts();
    const { port1, port2 } = new MessageChannelMain();
    const heard: unknown[] = [];
    port2.on("message", ({ data }) => heard.push(data));
    give(2, [port1]);
    give(3, [port2]);
    port2.start();
    ports.message(2, "m1", "to the other window");
    port2.postMessage("from the app");
    port2.close();

    expect(heard).toEqual([]);
    expect(sent).toEqual([
      { ports: ["m1"], type: "carry", window: 2 },
      { ports: ["m2"], type: "carry", window: 3 },
      { data: "to the other window", port: "m2", type: "port_post", window: 3 },
    ]);
  });

  it("relays between both ends given in one message", () => {
    const { give, ports, sent } = pagePorts();
    const { port1, port2 } = new MessageChannelMain();
    expect(give(2, [port1, port2])).toEqual(["m1", "m2"]);
    ports.message(2, "m1", "one");
    ports.message(2, "m2", "two");

    expect(sent).toEqual([
      { ports: ["m1", "m2"], type: "carry", window: 2 },
      { data: "one", port: "m2", type: "port_post", window: 2 },
      { data: "two", port: "m1", type: "port_post", window: 2 },
    ]);
  });

  it("relays a port a page sent on to another, with what came before", () => {
    const { give, ports, sent } = pagePorts();
    const [port] = ports.take(2, ["r1"]);
    if (port === undefined) {
      throw new Error("no port taken");
    } else {
      ports.message(2, "r1", "first");
      give(3, [port]);
      ports.message(3, "m1", "reply");

      expect(sent).toEqual([
        { ports: ["m1"], type: "carry", window: 3 },
        { data: "first", port: "m1", type: "port_post", window: 3 },
        { data: "reply", port: "r1", type: "port_post", window: 2 },
      ]);
    }
  });

  it("sends what the app posted before giving a port with it", () => {
    const { give, sent } = pagePorts();
    const { port1, port2 } = new MessageChannelMain();
    port1.postMessage("before");
    give(2, [port2]);

    expect(sent).toEqual([
      { ports: ["m1"], type: "carry", window: 2 },
      { data: "before", port: "m1", type: "port_post", window: 2 },
    ]);
  });

  it("moves none of the ports when one of them went elsewhere before", () => {
    const { give, sent } = pagePorts();
    const first = new MessageChannelMain();
    const second = new MessageChannelMain();
    give(2, [second.port2]);

    expect(() => give(3, [first.port2, second.port2])).toThrow(
      "a MessagePortMain goes elsewhere once, from its MessageChannelMain",
    );
    expect(() => give(3, [first.port1, first.port1])).toThrow(
      "a MessagePortMain goes elsewhere once, from its MessageChannelMain",
    );
    expect(() =>
      give(3, [first.port2, {} as unknown as MessagePortMain]),
    ).toThrow("only a MessagePortMain goes elsewhere");
    expect(give(3, [first.port2])).toEqual(["m2"]);
    expect(sent).toEqual([
      { ports: ["m1"], type: "carry", window: 2 },
      { ports: ["m2"], type: "carry", window: 3 },
    ]);
  });

  it("gives each end of a channel once, wherever the other went", () => {
    const { give } = pagePorts();
    const { port1, port2 } = new MessageChannelMain();
    give(2, [port1]);
    give(3, [port2]);

    expect(() => give(4, [port2])).toThrow(
      "a MessagePortMain goes elsewhere once, from its MessageChannelMain",
    );
  });

  it("carries the page's messages and close to the partner", async () => {
    const { give, ports } = pagePorts();
    const { port1, port2 } = new MessageChannelMain();
    give(2, [port2]);
    const closed = new Promise<void>((resolve) => {
      port1.once("close", () => resolve());
    });
    const message = nextMessage(port1);
    port1.start();

    ports.message(2, "m1", "hi");
    ports.closed(2, "m1");

    expect(await message).toBe("hi");
    await closed;
  });

  it("makes a port for each the page sent, linked to it", async () => {
    const { ports, sent } = pagePorts();

    const [port] = ports.take(2, ["r1"]);
    if (port === undefined) {
      throw new Error("no port taken");
    } else {
      const message = nextMessage(port);
      port.start();
      port.postMessage(5);
      ports.message(2, "r1", 50);

      expect(await message).toBe(50);
      expect(sent).toEqual([
        { data: 5, port: "r1", type: "port_post", window: 2 },
      ]);
    }
  });

  it("closes a window's ports when its page goes, and only that window's", () => {
    const { ports } = pagePorts();
    const heard: string[] = [];
    const [first, other] = [...ports.take(2, ["r1"]), ...ports.take(3, ["r1"])];
    first?.on("close", () => heard.push("window 2"));
    other?.on("close", () => heard.push("window 3"));

    ports.gone(2);

    expect(heard).toEqual(["window 2"]);
  });
});

describe(createLinkedPorts, () => {
  const linkedPorts = () => {
    const sent: (LinkedPortRequest | { type: "carry"; ports: string[] })[] = [];
    let next = 1;
    const ports = createLinkedPorts(
      (request) => sent.push(request),
      () => `u${next++}`,
    );
    const give = (given: readonly MessagePortMain[]) => {
      let named: string[] = [];
      ports.give(given, (names) => {
        named = names;
        sent.push({ ports: names, type: "carry" });
      });
      return named;
    };
    return { give, ports, sent };
  };

  it("carries a given port's partner's messages as they are, unlike a page's", () => {
    const { give, sent } = linkedPorts();
    const { port1, port2 } = new MessageChannelMain();
    const bytes = new Uint8Array([1, 2]);

    expect(give([port2])).toEqual(["u1"]);
    port1.postMessage({ bytes, gap: undefined });
    port1.close();

    expect(sent).toEqual([
      { ports: ["u1"], type: "carry" },
      { data: { bytes, gap: undefined }, port: "u1", type: "post" },
      { port: "u1", type: "close" },
    ]);
  });

  it("carries the other side's messages and close to the partner", async () => {
    const { give, ports } = linkedPorts();
    const { port1, port2 } = new MessageChannelMain();
    give([port2]);
    const closed = new Promise<void>((resolve) => {
      port1.once("close", () => resolve());
    });
    const message = nextMessage(port1);
    port1.start();

    ports.message("u1", "hi");
    ports.closed("u1");

    expect(await message).toBe("hi");
    await closed;
  });

  it("closes every port when the other side goes", () => {
    const { give, ports } = linkedPorts();
    const heard: string[] = [];
    const [taken] = ports.take(["c1"]);
    const { port1, port2 } = new MessageChannelMain();
    give([port2]);
    taken?.on("close", () => heard.push("taken"));
    port1.on("close", () => heard.push("given"));

    ports.gone();
    ports.message("c1", "late");

    expect(heard).toEqual(["taken", "given"]);
  });
});
