// The stand-in for Electron's `protocol`: each session's handlers for the
// requests its pages make, answered over the engine. See "Requests" in
// docs/architecture/ELECTRON-APPS.md.

import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { z } from "zod";
import type { electronEventSchema } from "../engine-wire-schemas.ts";
import type { ElectronRequest } from "../engine-wire-types.ts";
import type { BodyFlow } from "./body-flow.ts";
import { createBodyFlow } from "./body-flow.ts";
import { fileOf, fileResponse } from "./file-fetch.ts";
import type { Network } from "./network.ts";

/** What the host asks the engine about a session's protocols. */
export type ProtocolRequest = Extract<
  ElectronRequest,
  {
    readonly type:
      | "handle_protocol"
      | "unhandle_protocol"
      | "protocol_response"
      | "protocol_data"
      | "protocol_end";
  }
>;

/** A page's request in a scheme its session handles, as the engine sends it. */
export type IncomingRequest = Omit<
  Extract<z.infer<typeof electronEventSchema>, { type: "protocol_request" }>,
  "type"
>;

export type ProtocolHandler = (
  request: Request,
) => Response | Promise<Response>;

/** Electron's `Protocol`, one per session. */
export type Protocol = {
  readonly handle: (scheme: string, handler: ProtocolHandler) => void;
  readonly unhandle: (scheme: string) => void;
  readonly isProtocolHandled: (scheme: string) => boolean;
  /** Asks `handler` for the scheme ahead of its own: false when one is. */
  readonly intercept: (scheme: string, handler: ProtocolHandler) => boolean;
  readonly unintercept: (scheme: string) => boolean;
  readonly isIntercepted: (scheme: string) => boolean;
  /** Serves the scheme from directories on disk, as its one handler. */
  readonly registerSource: (scheme: string, source: ProtocolSource) => void;
  readonly getSource: (scheme: string) => ProtocolSource | null;
};

/** Electron's `ProtocolSource`: which directory serves which URLs. */
export type ProtocolSource = {
  readonly routes: readonly {
    readonly match?: { readonly host?: string; readonly path?: string };
    readonly source: {
      readonly type: string;
      readonly root: string;
      readonly index?: string;
      readonly headers?: Readonly<Record<string, string>>;
    };
  }[];
};

/**
 * The schemes whose requests the engine never hands an app, as Chromium
 * answers them itself. Matches `IsElectronHandleableScheme` in the engine's
 * `electron_schemes.cc`. Signal intercepts eight of them to refuse them.
 */
const NEVER_ASKED: ReadonlySet<string> = new Set([
  "about",
  "blob",
  "chrome",
  "chrome-error",
  "chrome-extension",
  "chrome-native",
  "chrome-search",
  "chrome-untrusted",
  "data",
  "devtools",
  "domicile",
  "filesystem",
  "googlechrome",
  "intent",
  "isolated-app",
  "javascript",
  "view-source",
  "ws",
  "wss",
]);

/**
 * The protocols of an app's sessions, named by Electron partition ("" the
 * app's own). Every session serves `file:` from the file system, as Electron
 * does, until the app handles `file:` itself. `send` asks the engine, and
 * `warn` tells the app's developer.
 */
export const createProtocols = (
  send: (request: ProtocolRequest) => void,
  network: Network,
  warn: (why: string) => void,
) => {
  const sessions = new Map<string, SessionHandlers>();
  /** The flow of each request a handler is answering, by its number. */
  const flows = new Map<number, BodyFlow>();

  const forSession = (session: string) => {
    const { handlers, interceptors, sources } =
      sessions.get(session) ??
      (() => {
        const made = {
          handlers: new Map(),
          interceptors: new Map(),
          sources: new Map(),
        };
        sessions.set(session, made);
        send({ scheme: "file", session, type: "handle_protocol" });
        return made;
      })();
    /** Whether the engine sends the app `scheme`'s requests. file: always. */
    const reaches = (scheme: string) =>
      handled(scheme) || interceptors.has(scheme);
    /** Whether the scheme has a handler or a source. file: always. */
    const handled = (scheme: string) =>
      scheme === "file" || handlers.has(scheme) || sources.has(scheme);
    /** Adds `handler` to `table`, telling the engine if it now reaches. */
    const add = <T>(table: Map<string, T>, scheme: string, handler: T) => {
      const reached = reaches(scheme);
      table.set(scheme, handler);
      if (NEVER_ASKED.has(scheme)) {
        warn(
          `the app's handler for ${scheme}: never runs: the engine answers that scheme itself`,
        );
      } else if (!reached) {
        send({ scheme, session, type: "handle_protocol" });
      }
    };
    /** Removes `scheme` from `table`, telling the engine if it no longer reaches. */
    const remove = <T>(table: Map<string, T>, scheme: string) => {
      const had = table.delete(scheme);
      if (had && !reaches(scheme) && !NEVER_ASKED.has(scheme)) {
        send({ scheme, session, type: "unhandle_protocol" });
      }
      return had;
    };
    const protocol: Protocol = {
      getSource: (scheme) => sources.get(scheme) ?? null,
      handle: (scheme, handler) => {
        if (handlers.has(scheme) || sources.has(scheme)) {
          throw new Error(`Failed to register protocol: ${scheme}`);
        }
        add(handlers, scheme, handler);
      },
      intercept: (scheme, handler) => {
        const free = !interceptors.has(scheme);
        if (free) {
          add(interceptors, scheme, handler);
        }
        return free;
      },
      isIntercepted: (scheme) => interceptors.has(scheme),
      isProtocolHandled: handled,
      registerSource: (scheme, source) => {
        if (handlers.has(scheme) || sources.has(scheme)) {
          throw new Error(`Failed to register protocol: ${scheme}`);
        }
        for (const { source: route } of source.routes) {
          if (route.type !== "directory") {
            throw new TypeError(
              `a source's type must be "directory", not ${JSON.stringify(route.type)}`,
            );
          } else if (!isAbsolute(route.root)) {
            throw new TypeError(
              `a source's root must be an absolute path: ${route.root}`,
            );
          }
        }
        add(sources, scheme, source);
      },
      unhandle: (scheme) => {
        remove(handlers, scheme);
        remove(sources, scheme);
      },
      unintercept: (scheme) => remove(interceptors, scheme),
    };
    return withLegacyProtocols(protocol, network);
  };

  /** Answers `incoming`, with the error when nothing gives a response. */
  const answer = async (incoming: IncomingRequest) => {
    try {
      await handle(incoming);
    } catch (error) {
      // Nothing has been sent: the engine would keep the request waiting.
      send({
        error: whyFailed(error),
        request: incoming.request,
        type: "protocol_response",
      });
    }
  };

  /** Answers `incoming` with its session's handler, or why there is none. */
  const handle = async (incoming: IncomingRequest) => {
    const { request } = incoming;
    const scheme = new URL(incoming.url).protocol.slice(0, -1);
    const handlers = sessions.get(incoming.session);
    const handler =
      handlers?.interceptors.get(scheme) ?? handlers?.handlers.get(scheme);
    const source = handlers?.sources.get(scheme);
    if (handler !== undefined) {
      const flow = createBodyFlow();
      flows.set(request, flow);
      try {
        await respond(send, request, scheme, flow, () =>
          handler(asRequest(incoming)),
        );
      } finally {
        flows.delete(request);
      }
    } else if (source !== undefined) {
      send(fromSource(source, incoming));
    } else if (scheme === "file") {
      send(fromFileSystem(incoming));
    } else {
      // The app unhandled the scheme as the page asked.
      send({
        error: `nothing handles ${scheme}: in this session`,
        request,
        type: "protocol_response",
      });
    }
  };

  return {
    answer,
    /** The page wants no more of `request`'s answer. */
    canceled: (request: number) => {
      flows.get(request)?.cancel();
    },
    forSession,
    /**
     * What answers `session`'s requests to `url` in the app itself, or none
     * where the network or the file system does.
     */
    handlerFor: (session: string, url: string): ProtocolHandler | undefined => {
      const scheme = new URL(url).protocol.slice(0, -1);
      const handlers = sessions.get(session);
      const source = handlers?.sources.get(scheme);
      return (
        handlers?.interceptors.get(scheme) ??
        handlers?.handlers.get(scheme) ??
        (source === undefined
          ? undefined
          : (request) => sourceResponse(source, request))
      );
    },
    /** The page took `bytes` of `request`'s streamed answer. */
    taken: (request: number, bytes: number) => {
      flows.get(request)?.taken(bytes);
    },
  };
};

/** The answer `source` gives `incoming`: a file the engine reads, or none. */
const fromSource = (
  source: ProtocolSource,
  incoming: IncomingRequest,
): ProtocolRequest => {
  const file =
    incoming.method === "GET" || incoming.method === "HEAD"
      ? sourceFile(source, new URL(incoming.url))
      : undefined;
  return file === undefined
    ? {
        error: FILE_NOT_FOUND,
        request: incoming.request,
        type: "protocol_response",
      }
    : {
        file: file.path,
        headers: file.headers,
        request: incoming.request,
        status: 200,
        type: "protocol_response",
      };
};

/** The answer `source` gives the app's own `request`. */
const sourceResponse = async (source: ProtocolSource, request: Request) => {
  const file = sourceFile(source, new URL(request.url));
  const response =
    file === undefined
      ? undefined
      : await fileResponse(file.path, new Headers(file.headers));
  if (response === undefined) {
    throw new Error(FILE_NOT_FOUND);
  } else {
    return response;
  }
};

/**
 * A `file:` URL's file, for the engine to read, ranges and all. One naming
 * another host has no path here.
 */
const fromFileSystem = (incoming: IncomingRequest): ProtocolRequest => {
  const { request } = incoming;
  try {
    return {
      file: fileURLToPath(incoming.url),
      headers: [],
      request,
      status: 200,
      type: "protocol_response",
    };
  } catch (error) {
    return { error: whyFailed(error), request, type: "protocol_response" };
  }
};

/** A session's handlers and sources, and its interceptors that come before them. */
type SessionHandlers = {
  readonly handlers: Map<string, ProtocolHandler>;
  readonly interceptors: Map<string, ProtocolHandler>;
  readonly sources: Map<string, ProtocolSource>;
};

/** What a source answers for what it doesn't serve, as Chromium names it. */
const FILE_NOT_FOUND = "net::ERR_FILE_NOT_FOUND";

/**
 * The file `source` serves for `url`, and the headers it adds, or none. A
 * route with a host wins over one without, then the longest path; the rest
 * of the URL's path is a path inside its root, which it can't leave.
 */
const sourceFile = (source: ProtocolSource, url: URL) => {
  const route = source.routes
    .map(({ match, source: served }) => ({
      host: match?.host,
      path: match?.path ?? "/",
      served,
    }))
    .filter(
      ({ host, path }) =>
        (host === undefined || host.toLowerCase() === url.host.toLowerCase()) &&
        url.pathname.startsWith(path),
    )
    .sort(
      (a, b) =>
        Number(b.host !== undefined) - Number(a.host !== undefined) ||
        b.path.length - a.path.length,
    )[0];
  const rest =
    route === undefined
      ? undefined
      : decodePath(url.pathname.slice(route.path.length));
  if (route === undefined || rest === undefined) {
    return undefined;
  } else {
    const index = route.served.index ?? "index.html";
    const wantsIndex = rest === "" || rest.endsWith("/");
    const path = join(route.served.root, rest, wantsIndex ? index : "");
    const inside = relative(route.served.root, path);
    const leaves =
      inside === "" || inside === ".." || inside.startsWith(`..${sep}`);
    return leaves || (wantsIndex && index === "")
      ? undefined
      : { headers: Object.entries(route.served.headers ?? {}), path };
  }
};

/** `path` decoded, or none for a stray `%`, which names no file. */
const decodePath = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch (error) {
    if (error instanceof URIError) {
      return undefined;
    } else {
      throw error;
    }
  }
};

/** What `protocol.registerSchemesAsPrivileged` is given for each scheme. */
export type CustomScheme = {
  readonly scheme: string;
  readonly privileges?: Readonly<Record<string, boolean | undefined>>;
};

const asRequest = (incoming: IncomingRequest) =>
  new Request(incoming.url, {
    headers: incoming.headers,
    method: incoming.method,
    ...(incoming.body === undefined
      ? {}
      : { body: Buffer.from(incoming.body, "base64") }),
  });

/** Sends `handle`'s response. Throws only before it sends anything. */
const respond = async (
  send: (request: ProtocolRequest) => void,
  request: number,
  scheme: string,
  flow: BodyFlow,
  handle: () => Response | Promise<Response>,
) => {
  const response = await handle();
  const headers = headerPairs(response.headers);
  const file = fetchedFile(response);
  if (response.type === "error") {
    send({
      error: `the ${scheme}: handler answered with a network error`,
      request,
      type: "protocol_response",
    });
  } else if (file !== undefined) {
    // A file the handler fetched, as VS Code answers its scripts: the engine
    // reads it, ranges and all, rather than this process streaming it.
    send({
      file,
      headers,
      request,
      status: response.status,
      type: "protocol_response",
    });
  } else if (response.body === null) {
    send({
      body: "",
      headers,
      request,
      status: response.status,
      type: "protocol_response",
    });
  } else {
    send({
      headers,
      request,
      status: response.status,
      stream: true,
      type: "protocol_response",
    });
    try {
      await flow.pour(response.body, (piece) => {
        send({
          data: piece.toString("base64"),
          request,
          type: "protocol_data",
        });
      });
      send({ request, type: "protocol_end" });
    } catch (error) {
      send({ error: whyFailed(error), request, type: "protocol_end" });
    }
  }
};

/**
 * The file a handler's response is, when it is `net.fetch`'s whole answer
 * for a `file:` URL, unread.
 */
const fetchedFile = (response: Response) =>
  response.status === 200 && !response.bodyUsed ? fileOf(response) : undefined;

/** A response's headers as pairs, each Set-Cookie its own. */
const headerPairs = (headers: Headers): [string, string][] => [
  ...[...headers.entries()].filter(([name]) => name !== "set-cookie"),
  ...headers
    .getSetCookie()
    .map((cookie): [string, string] => ["set-cookie", cookie]),
];

const whyFailed = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** What an Electron 24-style protocol handler hands its callback. */
type LegacyAnswer = string | Uint8Array | NodeJS.ReadableStream | LegacyDetails;

type LegacyDetails = {
  readonly error?: number;
  readonly path?: string;
  readonly data?: string | Uint8Array | NodeJS.ReadableStream;
  readonly url?: string;
  readonly method?: string;
  readonly mimeType?: string;
  readonly charset?: string;
  readonly statusCode?: number;
  readonly headers?: Record<string, string | string[]>;
  /** The body an HTTP answer sends. */
  readonly uploadData?: {
    readonly contentType?: string;
    readonly data: string | Uint8Array<ArrayBuffer>;
  };
};

type LegacyKind = "buffer" | "file" | "http" | "stream" | "string";

/** Electron's `ProtocolRequest`, from the request `handle` gives. */
const legacyRequest = async (request: Request) => ({
  headers: Object.fromEntries(request.headers),
  method: request.method,
  referrer: request.headers.get("referer") ?? "",
  uploadData:
    request.body === null
      ? []
      : [{ bytes: Buffer.from(await request.arrayBuffer()), type: "rawData" }],
  url: request.url,
});

const isStream = (value: unknown): value is NodeJS.ReadableStream =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { pipe?: unknown }).pipe === "function";

/** The types whose text a page reads in an encoding the answer names. */
const HAS_CHARSET = /^text\/|(?:java|ecma)script$/i;

/**
 * An answer's content type, as Electron gives it: its headers', else its
 * `mimeType`, else HTML, and in UTF-8 when it names no charset.
 */
const contentTypeOf = (
  headers: Headers,
  mimeType = "text/html",
  charset?: string,
) => {
  const type = headers.get("content-type") ?? mimeType;
  const named = /;\s*charset=/i.test(type);
  return !named && (charset !== undefined || HAS_CHARSET.test(type))
    ? `${type}; charset=${charset ?? "utf-8"}`
    : type;
};

/**
 * The `Response` a legacy handler's answer of `kind` to `request` stands for.
 * Throws for one that fails the request.
 */
export const legacyResponse = async (
  network: Network,
  kind: LegacyKind,
  answer: LegacyAnswer,
  request: Request,
): Promise<Response> => {
  const options =
    typeof answer === "string" ||
    answer instanceof Uint8Array ||
    isStream(answer)
      ? {}
      : answer;
  if (options.error !== undefined) {
    throw new Error(`the handler answered with net error ${options.error}`);
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    for (const each of [value].flat()) {
      headers.append(name, each);
    }
  }
  // A file's type goes by its extension when the answer names none.
  if (kind !== "file" || options.mimeType !== undefined) {
    headers.set(
      "content-type",
      contentTypeOf(headers, options.mimeType, options.charset),
    );
  }
  const status = options.statusCode ?? 200;
  const data =
    typeof answer === "string" ||
    answer instanceof Uint8Array ||
    isStream(answer)
      ? answer
      : answer.data;
  if (kind === "file") {
    const path = typeof answer === "string" ? answer : options.path;
    const file =
      path === undefined
        ? undefined
        : await fileResponse(path, headers, status);
    if (file === undefined) {
      throw new Error(FILE_NOT_FOUND);
    } else {
      return file;
    }
  } else if (kind === "http") {
    if (options.url === undefined) {
      throw new Error("the handler answered with no url");
    } else {
      return network.fetch(options.url, httpRequest(request, options));
    }
  } else if (isStream(data)) {
    const { Readable } = await import("node:stream");
    return new Response(
      Readable.toWeb(data as import("node:stream").Readable) as ReadableStream,
      { headers, status },
    );
  } else {
    return new Response(data ?? null, { headers, status });
  }
};

/** What an HTTP answer sends: `request` as the page made it, with its own body. */
const httpRequest = (
  request: Request,
  { method = request.method, uploadData }: LegacyDetails,
): RequestInit => {
  const headers = new Headers(request.headers);
  if (method === "GET" || method === "HEAD" || uploadData === undefined) {
    return { headers, method };
  } else {
    if (uploadData.contentType !== undefined) {
      headers.set("content-type", uploadData.contentType);
    }
    return { body: uploadData.data, headers, method };
  }
};

/**
 * Electron's `register*Protocol`, `intercept*Protocol` and their undoing and
 * asking, which apps written before `protocol.handle` call, on top of
 * `protocol`'s `handle` and `intercept`.
 */
export const withLegacyProtocols = <P extends Protocol>(
  protocol: P,
  network: Network,
) => {
  const legacy = new Set<string>();
  const register =
    (kind: LegacyKind) => (scheme: string, handler: LegacyHandler) => {
      if (scheme === "file") {
        // Electron keeps the handler and never asks it: it reads files itself.
        const free = !legacy.has(scheme);
        legacy.add(scheme);
        return free;
      } else if (protocol.isProtocolHandled(scheme)) {
        return false;
      }
      protocol.handle(scheme, fromLegacy(network, kind, handler));
      legacy.add(scheme);
      return true;
    };
  const intercept =
    (kind: LegacyKind) => (scheme: string, handler: LegacyHandler) =>
      protocol.intercept(scheme, fromLegacy(network, kind, handler));
  return {
    ...protocol,
    interceptBufferProtocol: intercept("buffer"),
    interceptFileProtocol: intercept("file"),
    interceptHttpProtocol: intercept("http"),
    interceptStreamProtocol: intercept("stream"),
    interceptStringProtocol: intercept("string"),
    isProtocolIntercepted: protocol.isIntercepted,
    isProtocolRegistered: (scheme: string) => legacy.has(scheme),
    registerBufferProtocol: register("buffer"),
    registerFileProtocol: register("file"),
    registerHttpProtocol: register("http"),
    registerStreamProtocol: register("stream"),
    registerStringProtocol: register("string"),
    uninterceptProtocol: protocol.unintercept,
    unregisterProtocol: (scheme: string) => {
      const had = legacy.delete(scheme);
      if (had && scheme !== "file") {
        protocol.unhandle(scheme);
      }
      return had;
    },
  };
};

/** An Electron 24-style handler, which answers through its callback. */
type LegacyHandler = (
  request: unknown,
  callback: (answer: LegacyAnswer) => void,
) => void;

/** `protocol.handle`'s handler for a legacy handler answering `kind`. */
const fromLegacy =
  (
    network: Network,
    kind: LegacyKind,
    handler: LegacyHandler,
  ): ProtocolHandler =>
  async (request) => {
    const asked = await legacyRequest(request);
    const answer = await new Promise<LegacyAnswer>((resolve) => {
      handler(asked, resolve);
    });
    return legacyResponse(network, kind, answer, request);
  };
