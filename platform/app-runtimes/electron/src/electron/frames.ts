// The frames of a page the engine names in its navigation events: the main
// frame, and an object for each other frame. The engine runs the app's
// scripts and IPC only in a page's main frame, so the others say who they are
// and where they are, and nothing more.

import { EventEmitter } from "node:events";
import type { z } from "zod";

import type { WireFrame } from "../engine.ts";
import type { leavingPageSchema } from "../engine-wire-schemas.ts";

/** What a page's main frame needs to stand for the engine's main frame. */
export type IdentifiedFrame = {
  readonly identify: (frame: WireFrame) => void;
  readonly processId: number;
  readonly routingId: number;
};

/** A frame of a page but its main frame, as Electron's events give one. */
export class SubFrame<Top> extends EventEmitter {
  #url = "";
  /** Its document's origin, as the engine committed it. */
  #origin = "null";
  /** Its document went with the main frame's, and it with it. */
  #gone = false;

  readonly processId: number;
  readonly routingId: number;
  readonly top: Top;

  constructor(processId: number, routingId: number, top: Top) {
    super();
    this.processId = processId;
    this.routingId = routingId;
    this.top = top;
  }

  get url() {
    return this.#url;
  }
  get origin() {
    return this.#origin;
  }
  get detached() {
    return this.#gone;
  }
  /** The engine committed a document at `url`, of `origin`, in it. */
  readonly committed = (url: string, origin: string) => {
    this.#url = url;
    this.#origin = origin;
  };
  readonly isDestroyed = () => this.#gone;
  /** The main frame's new document took this frame's away. */
  readonly destroy = () => {
    this.#gone = true;
  };
  readonly executeJavaScript = (_code: string) =>
    Promise.reject(new Error(MAIN_FRAME_ONLY));
  readonly send = (_channel: string) => {
    throw new Error(MAIN_FRAME_ONLY);
  };
  readonly postMessage = (_channel: string) => {
    throw new Error(MAIN_FRAME_ONLY);
  };
}

/**
 * The main frame of a page another has replaced, whose unload still sends: an
 * event's `senderFrame`, so an app that checks who sent it sees that page.
 * What the app sends it goes nowhere, as nothing in it hears any more.
 */
class LeavingFrame<Page> extends EventEmitter {
  readonly page: Page;
  readonly processId: number;
  readonly routingId: number;
  readonly url: string;
  readonly origin: string;
  readonly detached = true;
  readonly parent = null;

  constructor(
    { frame, origin, url }: z.infer<typeof leavingPageSchema>,
    page: Page,
  ) {
    super();
    this.page = page;
    this.processId = frame.process;
    this.routingId = frame.routing;
    this.url = url;
    this.origin = origin;
  }

  get top() {
    return this;
  }
  readonly isDestroyed = () => false;
  readonly executeJavaScript = (_code: string) =>
    Promise.reject(new Error("the frame's page was replaced"));
  readonly send = (_channel: string) => undefined;
  readonly postMessage = (_channel: string) => undefined;
}

/** The frame that sent the IPC of `page`, if another has replaced it. */
export const leavingFrame = <Page>(
  {
    leaving,
  }: { readonly leaving?: z.infer<typeof leavingPageSchema> | undefined },
  page: Page,
): LeavingFrame<Page> | undefined =>
  leaving === undefined ? undefined : new LeavingFrame(leaving, page);

const MAIN_FRAME_ONLY =
  "Domicile's engine runs the app's scripts and IPC only in a page's main frame";

/**
 * The frames of a page whose main frame is `main`: each `frame` the engine
 * names, the main frame when it is that (`isMain`, or its ids), or null for
 * none.
 */
export const createFrames = <Main extends IdentifiedFrame>(main: Main) => {
  const others = new Map<string, SubFrame<Main>>();
  const frame = (
    wire: WireFrame | undefined,
    isMain: boolean,
  ): Main | SubFrame<Main> | null => {
    if (wire === undefined) {
      return null;
    } else if (isMain) {
      main.identify(wire);
      return main;
    } else if (
      wire.process === main.processId &&
      wire.routing === main.routingId
    ) {
      return main;
    } else {
      const key = `${wire.process}:${wire.routing}`;
      const known = others.get(key);
      const found = known ?? new SubFrame(wire.process, wire.routing, main);
      others.set(key, found);
      return found;
    }
  };
  return {
    /**
     * The frame that asked for something. A request can end after a
     * navigation took its frame away, so it says nothing new of the page's.
     */
    asked: (wire: WireFrame, isMain: boolean): Main | SubFrame<Main> =>
      isMain
        ? main
        : (others.get(`${wire.process}:${wire.routing}`) ??
          new SubFrame(wire.process, wire.routing, main)),
    /** A new document in the main frame: the old one's frames are gone. */
    clear: () => {
      for (const other of others.values()) {
        other.destroy();
      }
      others.clear();
    },
    frame,
  };
};
