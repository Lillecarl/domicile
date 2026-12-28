// The stand-ins for Electron's `MessageChannelMain` and `MessagePortMain`, and
// the ports the app shares with its windows' pages over the engine. See
// "Message ports" in docs/architecture/ELECTRON-APPS.md.

import { EventEmitter } from "node:events";
import type { ElectronRequest } from "../engine-wire-types.ts";
import { appOwned } from "./app-owned.ts";
import { portMessageToWire } from "./wire-values.ts";

/** What the host asks the engine for a port shared with a page. */
export type PortRequest = Extract<
  ElectronRequest,
  { type: "port_post" | "port_close" }
>;

/** A message on a port, with the ports sent with it. */
type Message = {
  readonly data: unknown;
  readonly ports: readonly MessagePortMain[];
};

/** Where a port's messages go: the other end, here or in a page. */
type Peer = {
  readonly post: (message: Message) => void;
  readonly close: () => void;
};

/** What this module, and only it, does to a port. */
type Control = {
  /** A message from the other end. */
  readonly deliver: (message: Message) => void;
  /** The other end closed. */
  readonly end: () => void;
  readonly link: (peer: Peer) => void;
  /** The other end, while it's a port here. */
  readonly partner: MessagePortMain | undefined;
  /** Makes `to` the other end, or none. */
  readonly pair: (to: MessagePortMain | undefined) => void;
  /**
   * Hands what comes from the other end, waiting or still to come, to
   * `to` instead, and leaves the port as one sent elsewhere: it carries
   * nothing more. Returns the other end, if it's still open.
   */
  readonly redirect: (to: Receiver) => Peer | undefined;
};

/** Where what comes from a port's other end goes, once it went elsewhere. */
type Receiver = {
  readonly deliver: (message: Message) => void;
  readonly end: () => void;
};

const controls = new WeakMap<MessagePortMain, Control>();

/**
 * Electron's `MessagePortMain`. Messages wait until `start()`, and the port
 * says `close` when its other end closes.
 */
export class MessagePortMain extends EventEmitter<{
  close: [];
  message: [event: { data: unknown; ports: MessagePortMain[] }];
}> {
  #peer: Peer | undefined = undefined;
  #started = false;
  #waiting: Message[] = [];

  constructor() {
    super();
    let partner: MessagePortMain | undefined;
    let redirected: Receiver | undefined;
    controls.set(this, {
      deliver: (message) => {
        if (redirected !== undefined) {
          redirected.deliver(message);
        } else if (this.#started) {
          this.#hear(message);
        } else {
          this.#waiting.push(message);
        }
      },
      end: () => {
        if (redirected !== undefined) {
          redirected.end();
        } else if (this.#peer !== undefined) {
          this.#peer = undefined;
          this.emit("close");
        }
      },
      link: (peer) => {
        this.#peer = peer;
      },
      pair: (to) => {
        partner = to;
      },
      get partner() {
        return partner;
      },
      redirect: (to) => {
        const peer = this.#peer;
        this.#peer = undefined;
        redirected = to;
        for (const message of this.#waiting.splice(0)) {
          to.deliver(message);
        }
        return peer;
      },
    });
  }

  /**
   * Sends `message` to the other end, with `transfer`'s ports. On a closed
   * port it goes nowhere, as on the web.
   */
  readonly postMessage = (
    message: unknown,
    transfer: readonly MessagePortMain[] = [],
  ) => {
    this.#peer?.post({ data: message, ports: transfer });
  };

  #hear({ data, ports }: Message) {
    this.emit("message", { data, ports: [...ports] });
  }

  readonly start = () => {
    this.#started = true;
    for (const message of this.#waiting.splice(0)) {
      this.#hear(message);
    }
  };

  /** Closes the port. Closing one twice does nothing, as on the web. */
  readonly close = () => {
    const peer = this.#peer;
    this.#peer = undefined;
    peer?.close();
  };
}

/** Electron's `MessageChannelMain`: two ports, each the other's other end. */
export class MessageChannelMain {
  readonly port1 = new MessagePortMain();
  readonly port2 = new MessagePortMain();

  constructor() {
    entangle(this.port1, this.port2);
    entangle(this.port2, this.port1);
  }
}

/** What linked ports ask the other side for, by port name. */
export type LinkedPortRequest =
  | {
      readonly type: "post";
      readonly port: string;
      readonly data: unknown;
      /** The names of the ports sent with it, if any. */
      readonly ports?: readonly string[];
    }
  | { readonly type: "close"; readonly port: string };

/**
 * Ports whose other ends are on another side (a page, a utility process),
 * each named. `send` carries a port's messages and close there, its data as
 * it is; `name` names a port given there.
 */
export const createLinkedPorts = (
  send: (request: LinkedPortRequest) => void,
  name: () => string,
) => {
  const linked = new Map<string, MessagePortMain>();

  const attach = (port: string, local: MessagePortMain) => {
    linked.set(port, local);
    control(local).link({
      close: () => {
        linked.delete(port);
        send({ port, type: "close" });
      },
      post: ({ data, ports }) => {
        if (ports.length === 0) {
          send({ data, port, type: "post" });
        } else {
          give(ports, (names) => {
            send({ data, port, ports: names, type: "post" });
          });
        }
      },
    });
  };

  const give = (
    given: readonly MessagePortMain[],
    carry: (names: string[]) => void,
  ) => {
    if (given.some((port) => !controls.has(port))) {
      throw new TypeError("only a MessagePortMain goes elsewhere");
    } else if (
      new Set(given).size !== given.length ||
      given.some((port) => sent.has(port))
    ) {
      throw new Error(
        "a MessagePortMain goes elsewhere once, from its MessageChannelMain",
      );
    }
    const moved = given.map((port) => transfer(port));
    carry(
      moved.map(({ local }) => {
        const port = name();
        attach(port, local);
        return port;
      }),
    );
    for (const { linked } of moved) {
      linked();
    }
  };

  const take = (names: readonly string[]) =>
    names.map((port) => {
      const local = new MessagePortMain();
      attach(port, local);
      return local;
    });

  return {
    /** The other side closed its end of port `port`. */
    closed: (port: string) => {
      const local = linked.get(port);
      if (local !== undefined) {
        linked.delete(port);
        control(local).end();
      }
    },
    /**
     * Sends `given`, ends of MessageChannelMains, to the other side, and links
     * each one's partner there instead. `carry` sends the message that names
     * them there; what waited for them goes after it, once the other side
     * knows the names. Refuses, moving none, if any went elsewhere before.
     */
    give,
    /** The other side went, and every port it had. */
    gone: () => {
      const ended = [...linked.values()];
      linked.clear();
      for (const local of ended) {
        control(local).end();
      }
    },
    /** A message from the other side on port `port`, with the ports `names`. */
    message: (port: string, data: unknown, names: readonly string[] = []) => {
      // The other side may send on a port closed here before it heard: the
      // message has nowhere to go, as on the web.
      const local = linked.get(port);
      if (local !== undefined) {
        control(local).deliver({ data, ports: take(names) });
      }
    },
    /** The ports the other side sent with a message, each linked to its end. */
    take,
  };
};

/**
 * The ports an app shares with its windows' pages: each is one end of a pipe
 * whose other end is a MessagePort in the page, named by who made it ("m1"
 * by the app, "r1" by the page). `send` asks the engine.
 */
export const createPagePorts = (send: (request: PortRequest) => void) => {
  const windows = new Map<number, ReturnType<typeof createLinkedPorts>>();
  let next = 1;

  const of = (window: number) => {
    const found = windows.get(window);
    if (found === undefined) {
      const made = createLinkedPorts(
        (request) => {
          send(
            request.type === "post"
              ? {
                  data: portMessageToWire(request.data, request.ports ?? []),
                  port: request.port,
                  type: "port_post",
                  window,
                }
              : { port: request.port, type: "port_close", window },
          );
        },
        () => `m${next++}`,
      );
      windows.set(window, made);
      return made;
    } else {
      return found;
    }
  };

  return {
    /** A page closed its end of port `port`. */
    closed: (window: number, port: string) => {
      windows.get(window)?.closed(port);
    },
    /**
     * Sends `given`, ends of MessageChannelMains, to window `window`'s page,
     * and links each one's partner to the page instead. `carry` sends the
     * message that names them there.
     */
    give: (
      window: number,
      given: readonly MessagePortMain[],
      carry: (names: string[]) => void,
    ) => of(window).give(given, carry),
    /** Window `window`'s page went, and every port it had with it. */
    gone: (window: number) => {
      windows.get(window)?.gone();
      windows.delete(window);
    },
    /** A message from the page on port `port`. */
    message: (
      window: number,
      port: string,
      { data, ports }: { data: unknown; ports: readonly string[] },
    ) => {
      windows.get(window)?.message(port, appOwned(data), ports);
    },
    /** The ports a page sent with a message, each linked to its end there. */
    take: (window: number, names: readonly string[]) => of(window).take(names),
  };
};

const entangle = (from: MessagePortMain, to: MessagePortMain) => {
  const link = control(from);
  link.pair(to);
  link.link({
    close: () => {
      link.pair(undefined);
      control(to).pair(undefined);
      control(to).end();
    },
    post: ({ data, ports }) => {
      control(to).deliver({ data: structuredClone(data), ports });
    },
  });
};

/** Ports already sent elsewhere: each goes once, as in Electron. */
const sent = new WeakSet<MessagePortMain>();

/**
 * Takes `port` out of its channel, for a page or a utility process, and
 * returns the port here that stands for it (`local`): its partner, or, when
 * the partner went elsewhere first (VSCodium sends one end of a channel to
 * its window and the other to its extension host), a new port that relays to
 * where the partner went. `linked` is called once the other side knows
 * `local`'s name: what waited on `port` goes there then.
 */
const transfer = (port: MessagePortMain) => {
  sent.add(port);
  const partner = control(port).partner;
  if (partner === undefined) {
    return relayed(port);
  } else {
    control(port).pair(undefined);
    control(port).link({ close: () => undefined, post: () => undefined });
    control(partner).pair(undefined);
    // What the partner sent before `port` went goes with it, as in Electron.
    const linked = () => {
      control(port).redirect({
        deliver: ({ data, ports }) => partner.postMessage(data, ports),
        end: () => undefined,
      });
    };
    return { linked, local: partner };
  }
};

/**
 * A new port that stands for `port` where `port`'s partner went: what comes
 * there goes to `port`'s other end, and the other way. What waits on `port`
 * goes once the new port is linked, so nothing is lost, and `port` itself
 * carries nothing more, as a port sent elsewhere. When `port`'s other end
 * already closed, the new port closes at once.
 */
const relayed = (port: MessagePortMain) => {
  const relay = new MessagePortMain();
  const linked = () => {
    const other = control(port).redirect({
      deliver: ({ data, ports }) => relay.postMessage(data, ports),
      end: () => relay.close(),
    });
    if (other === undefined) {
      relay.close();
    } else {
      relay.on("message", (message) => other.post(message));
      relay.once("close", () => other.close());
      relay.start();
    }
  };
  return { linked, local: relay };
};

const control = (port: MessagePortMain) => {
  const found = controls.get(port);
  if (found === undefined) {
    throw new Error("every MessagePortMain has its control");
  } else {
    return found;
  }
};
