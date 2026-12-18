// The stand-ins for Electron's `MessageChannelMain` and `MessagePortMain`, and
// the ports the app shares with its windows' pages over the engine. See
// "Message ports" in docs/architecture/ELECTRON-APPS.md.

import { EventEmitter } from "node:events";
import type { ElectronRequest } from "../engine-wire-types.ts";
import { toWire } from "./wire-values.ts";

/** What the host asks the engine for a port shared with a page. */
export type PortRequest = Extract<
  ElectronRequest,
  { type: "port_post" | "port_close" }
>;

/** Where a port's messages go: the other end, here or in a page. */
type Peer = {
  readonly post: (data: unknown) => void;
  readonly close: () => void;
};

/** What this module, and only it, does to a port. */
type Control = {
  /** A message from the other end. */
  readonly deliver: (data: unknown) => void;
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
  readonly deliver: (data: unknown) => void;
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
  #waiting: unknown[] = [];

  constructor() {
    super();
    let partner: MessagePortMain | undefined;
    let redirected: Receiver | undefined;
    controls.set(this, {
      deliver: (data) => {
        if (redirected !== undefined) {
          redirected.deliver(data);
        } else if (this.#started) {
          this.emit("message", { data, ports: [] });
        } else {
          this.#waiting.push(data);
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
        for (const data of this.#waiting.splice(0)) {
          to.deliver(data);
        }
        return peer;
      },
    });
  }

  /** Sends `message` to the other end. On a closed port it goes nowhere, as on the web. */
  readonly postMessage = (message: unknown) => {
    this.#peer?.post(message);
  };

  readonly start = () => {
    this.#started = true;
    for (const data of this.#waiting.splice(0)) {
      this.emit("message", { data, ports: [] });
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
  | { readonly type: "post"; readonly port: string; readonly data: unknown }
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
      post: (data) => {
        send({ data, port, type: "post" });
      },
    });
  };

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
    give: (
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
    },
    /** The other side went, and every port it had. */
    gone: () => {
      const ended = [...linked.values()];
      linked.clear();
      for (const local of ended) {
        control(local).end();
      }
    },
    /** A message from the other side on port `port`. */
    message: (port: string, data: unknown) => {
      // The other side may send on a port closed here before it heard: the
      // message has nowhere to go, as on the web.
      const local = linked.get(port);
      if (local !== undefined) {
        control(local).deliver(data);
      }
    },
    /** The ports the other side sent with a message, each linked to its end. */
    take: (names: readonly string[]) =>
      names.map((port) => {
        const local = new MessagePortMain();
        attach(port, local);
        return local;
      }),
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
                  data: toWire(request.data),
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
    message: (window: number, port: string, data: unknown) => {
      windows.get(window)?.message(port, data);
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
    post: (data) => {
      control(to).deliver(structuredClone(data));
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
        deliver: (data) => partner.postMessage(data),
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
      deliver: (data) => relay.postMessage(data),
      end: () => relay.close(),
    });
    if (other === undefined) {
      relay.close();
    } else {
      relay.on("message", ({ data }) => other.post(data));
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
