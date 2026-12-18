// The stand-in for Electron's `protocol`: each session's handlers for the
// requests its pages make, answered over the engine. See "Requests" in
// docs/architecture/ELECTRON-APPS.md.

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { z } from "zod";
import type { electronEventSchema } from "../engine-wire-schemas";
import type { ElectronRequest } from "../engine-wire-types";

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
 * The protocols of an app's sessions, named by Electron partition ("" the
 * app's own). Every session serves `file:` from the file system, as Electron
 * does, until the app handles `file:` itself. `send` asks the engine.
 */
export const createProtocols = (send: (request: ProtocolRequest) => void) => {
  const sessions = new Map<string, SessionHandlers>();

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
      if (!reached) {
        send({ scheme, session, type: "handle_protocol" });
      }
    };
    /** Removes `scheme` from `table`, telling the engine if it no longer reaches. */
    const remove = <T>(table: Map<string, T>, scheme: string) => {
      const had = table.delete(scheme);
      if (had && !reaches(scheme)) {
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
    return withLegacyProtocols(protocol);
  };

  /** Answers `incoming` with its session's handler, or why there is none. */
  const answer = async (incoming: IncomingRequest) => {
    const { request } = incoming;
    const scheme = new URL(incoming.url).protocol.slice(0, -1);
    const handlers = sessions.get(incoming.session);
    const handler =
      handlers?.interceptors.get(scheme) ?? handlers?.handlers.get(scheme);
    const source = handlers?.sources.get(scheme);
    if (handler !== undefined) {
      await respond(send, request, scheme, () => handler(asRequest(incoming)));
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

  return { answer, forSession };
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
  if (route === undefined) {
    return undefined;
  } else {
    const rest = decodeURIComponent(url.pathname.slice(route.path.length));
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

const respond = async (
  send: (request: ProtocolRequest) => void,
  request: number,
  scheme: string,
  handle: () => Response | Promise<Response>,
) => {
  let response: Response;
  try {
    response = await handle();
  } catch (error) {
    send({ error: whyFailed(error), request, type: "protocol_response" });
    return;
  }
  // Before the body: Bun drops the Content-Type it gives a file's or a
  // Blob's response, as `fetch` of a `file:` URL answers, once `body` is
  // read. VS Code answers its pages' scripts so, and a module script with no
  // Content-Type fails strict MIME checking.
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
      for await (const piece of response.body) {
        send({
          data: Buffer.from(piece).toString("base64"),
          request,
          type: "protocol_data",
        });
      }
      send({ request, type: "protocol_end" });
    } catch (error) {
      send({ error: whyFailed(error), request, type: "protocol_end" });
    }
  }
};

/**
 * The file a handler's response is, unchanged, when it is `fetch`'s whole
 * answer for a `file:` URL: only `fetch` gives a response its URL.
 */
const fetchedFile = (response: Response) =>
  response.status === 200 && response.url.startsWith("file:")
    ? fileURLToPath(response.url)
    : undefined;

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
type LegacyAnswer =
  | string
  | Uint8Array
  | NodeJS.ReadableStream
  | {
      readonly error?: number;
      readonly path?: string;
      readonly data?: string | Uint8Array | NodeJS.ReadableStream;
      readonly url?: string;
      readonly method?: string;
      readonly mimeType?: string;
      readonly charset?: string;
      readonly statusCode?: number;
      readonly headers?: Record<string, string | string[]>;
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

/** Chromium's net errors a handler answers with, as HTTP statuses. */
const statusOfError = (error: number) =>
  error === -6 || error === -10 ? 404 : 500;

/**
 * A served file's type by its extension, as Bun's `Bun.file(path).type` gives
 * it, for the kinds a page loads. Any other is left for Chromium to sniff.
 */
const FILE_TYPES: Readonly<Record<string, string>> = {
  aac: "audio/x-aac",
  apng: "image/apng",
  avif: "image/avif",
  bmp: "image/x-ms-bmp",
  cjs: "text/javascript;charset=utf-8",
  css: "text/css;charset=utf-8",
  csv: "text/csv",
  flac: "audio/x-flac",
  gif: "image/gif",
  htm: "text/html;charset=utf-8",
  html: "text/html;charset=utf-8",
  ico: "image/x-icon",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  js: "text/javascript;charset=utf-8",
  json: "application/json;charset=utf-8",
  m4a: "audio/x-m4a",
  map: "application/json;charset=utf-8",
  md: "text/markdown",
  mjs: "text/javascript;charset=utf-8",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  ogg: "audio/ogg",
  opus: "audio/ogg",
  otf: "font/otf",
  pdf: "application/pdf",
  png: "image/png",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  txt: "text/plain;charset=utf-8",
  wasm: "application/wasm",
  wav: "audio/x-wav",
  webm: "video/webm",
  webmanifest: "application/manifest+json",
  webp: "image/webp",
  woff: "font/woff",
  woff2: "font/woff2",
  xhtml: "application/xhtml+xml",
  xml: "application/xml",
};

/** The `Response` a legacy handler's answer of `kind` stands for. */
export const legacyResponse = async (
  kind: LegacyKind,
  answer: LegacyAnswer,
): Promise<Response> => {
  const options =
    typeof answer === "string" ||
    answer instanceof Uint8Array ||
    isStream(answer)
      ? {}
      : answer;
  if (options.error !== undefined) {
    return new Response(null, { status: statusOfError(options.error) });
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    for (const each of [value].flat()) {
      headers.append(name, each);
    }
  }
  if (options.mimeType !== undefined) {
    headers.set(
      "content-type",
      options.charset === undefined
        ? options.mimeType
        : `${options.mimeType}; charset=${options.charset}`,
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
    if (path === undefined) {
      return new Response(null, { status: 404 });
    }
    // Through `fs`, which the sandbox checks: `Bun.file` by name is `native`.
    const stats = await stat(path).catch(() => undefined);
    if (stats === undefined || !stats.isFile()) {
      return new Response(null, { status: 404 });
    }
    if (!headers.has("content-length")) {
      headers.set("content-length", String(stats.size));
    }
    const type = FILE_TYPES[extname(path).slice(1).toLowerCase()];
    if (!headers.has("content-type") && type !== undefined) {
      headers.set("content-type", type);
    }
    return new Response(
      Readable.toWeb(createReadStream(path)) as ReadableStream,
      { headers, status },
    );
  } else if (kind === "http") {
    if (options.url === undefined) {
      return new Response(null, { status: 500 });
    }
    return fetch(options.url, { method: options.method ?? "GET" });
  } else if (isStream(data)) {
    return new Response(
      Readable.toWeb(data as import("node:stream").Readable) as ReadableStream,
      { headers, status },
    );
  } else {
    return new Response(data ?? null, { headers, status });
  }
};

/**
 * Electron's `register*Protocol`, `intercept*Protocol` and their undoing and
 * asking, which apps written before `protocol.handle` call, on top of
 * `protocol`'s `handle` and `intercept`.
 */
export const withLegacyProtocols = <P extends Protocol>(protocol: P) => {
  const legacy = new Set<string>();
  const register =
    (kind: LegacyKind) => (scheme: string, handler: LegacyHandler) => {
      if (protocol.isProtocolHandled(scheme) && scheme !== "file") {
        return false;
      }
      protocol.handle(scheme, fromLegacy(kind, handler));
      legacy.add(scheme);
      return true;
    };
  const intercept =
    (kind: LegacyKind) => (scheme: string, handler: LegacyHandler) =>
      protocol.intercept(scheme, fromLegacy(kind, handler));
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
      if (had) {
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
  (kind: LegacyKind, handler: LegacyHandler): ProtocolHandler =>
  async (request) => {
    const asked = await legacyRequest(request);
    const answer = await new Promise<LegacyAnswer>((resolve) => {
      handler(asked, resolve);
    });
    return legacyResponse(kind, answer);
  };
