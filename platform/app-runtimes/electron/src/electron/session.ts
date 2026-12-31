// The stand-in for Electron's `session`: one per partition, each with its own
// protocol handlers, webRequest listeners, cookies, storage and permission
// handlers. Each is a partition inside the app's own in the engine,
// so no session reaches another app's storage. See "Requests" in
// docs/architecture/ELECTRON-APPS.md.

import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { isAbsolute } from "node:path";

import type { IncomingPreconnect } from "../engine.ts";
import { Priority, say } from "../journal.ts";
import type { DisplayMediaRequestHandler } from "./desktop-capturer.ts";
import { setDisplayMediaRequestHandler } from "./desktop-capturer.ts";
import { EXTENSIONS } from "./extensions.ts";
import { fetchWithFiles } from "./file-fetch.ts";
import type { Network } from "./network.ts";
import type { NetworkEmulationOptions } from "./network-emulation.ts";
import { createNetworkEmulation } from "./network-emulation.ts";
import type { PageMethod } from "./page-control.ts";
import type {
  createPermissions,
  PermissionCheckHandler,
  PermissionRequestHandler,
  Permissions,
} from "./permissions.ts";
import type { createProtocols, Protocol, ProtocolHandler } from "./protocol.ts";
import type { ProxyConfig } from "./proxy.ts";
import { setProxy } from "./proxy.ts";
import { headersToDrop, MAX_REDIRECTS, redirectOf } from "./redirects.ts";
import type { ServiceWorkerEvent } from "./service-workers.ts";
import { createServiceWorkers } from "./service-workers.ts";
import type {
  ClearDataOptions,
  ClearStorageDataOptions,
  Cookies,
  createSessionCalls,
  ResolveHostOptions,
  SessionCalls,
  SharedDictionaryIsolationKey,
} from "./session-calls.ts";
import type { CookieRequest } from "./session-cookies.ts";
import { cookieHeader, giveJar, keepCookies } from "./session-cookies.ts";
import type { createWebRequests, WebRequest } from "./web-request.ts";

const partitions = new WeakMap<Session, string>();
/** What each session's calls are, for learnStoragePath. */
const sessionCalls = new WeakMap<Session, SessionCalls>();
/** Where each persistent session keeps its data, once the engine says. */
const storagePaths = new WeakMap<Session, string>();
/** Each session's service workers, from the app's first use. */
const watchedWorkers = new WeakMap<
  Session,
  ReturnType<typeof createServiceWorkers>
>();

/** Each session's network emulation, which its pages follow. */
const emulations = new WeakMap<
  Session,
  ReturnType<typeof createNetworkEmulation>
>();

/** `fetch`'s options, with Electron's own. */
type SessionRequestInit = RequestInit & {
  /** Sends the request out even in a scheme the app handles. */
  readonly bypassCustomProtocolHandlers?: boolean;
};

/** Electron's `PreloadScript`. */
type PreloadScript = {
  readonly type: "frame" | "service-worker";
  readonly id: string;
  readonly filePath: string;
};

/** Electron's `PreloadScriptRegistration`, the keys the host takes. */
type PreloadScriptRegistration = {
  readonly type: "frame" | "service-worker";
  readonly id?: string;
  readonly filePath: string;
  readonly matches?: readonly string[];
  readonly excludeMatches?: readonly string[];
  readonly includeGlobs?: readonly string[];
  readonly excludeGlobs?: readonly string[];
};

/** Electron's SSLConfigConfig. */
type SSLConfig = {
  readonly disabledCipherSuites?: readonly number[];
  readonly maxVersion?: TLSVersion;
  readonly minVersion?: TLSVersion;
};

type TLSVersion = "tls1" | "tls1.1" | "tls1.2" | "tls1.3";

/** Electron's `Session`, as far as the host has it. */
export class Session extends EventEmitter {
  readonly cookies: Cookies;
  readonly #calls: SessionCalls;
  readonly #network: Network;
  readonly #handlerFor: (url: string) => ProtocolHandler | undefined;
  readonly #permissions: Permissions;

  readonly protocol: Protocol;
  readonly webRequest: WebRequest;

  constructor(
    partition: string,
    protocol: Protocol,
    handlerFor: (url: string) => ProtocolHandler | undefined,
    webRequest: WebRequest,
    calls: SessionCalls,
    permissions: Permissions,
    network: Network,
  ) {
    super();
    this.protocol = protocol;
    this.#handlerFor = handlerFor;
    this.webRequest = webRequest;
    partitions.set(this, partition);
    sessionCalls.set(this, calls);
    this.cookies = calls.cookies;
    giveJar(this, {
      cookies: calls.cookies,
      refused: (why) => {
        say(Priority.Debug, `electron-host: ${why}`);
      },
      send: (input, init) => this.#send(input, init),
      userAgent: calls.getUserAgent,
    });
    this.#calls = calls;
    this.#network = network;
    this.#permissions = permissions;
    emulations.set(this, this.#emulation);
  }

  readonly #emulation = createNetworkEmulation();

  enableNetworkEmulation(options: NetworkEmulationOptions) {
    this.#emulation.enable(options);
  }

  disableNetworkEmulation() {
    this.#emulation.disable();
  }

  /** Watched from the app's first use, as an app reaches for it as it starts. */
  get serviceWorkers() {
    const found = watchedWorkers.get(this);
    if (found === undefined) {
      const made = createServiceWorkers(this.#calls.watchServiceWorkers);
      watchedWorkers.set(this, made);
      return made.serviceWorkers;
    } else {
      return found.serviceWorkers;
    }
  }

  /**
   * The engine keeps no net log for the app yet: logging never starts, and
   * asking it to says so.
   */
  readonly netLog = {
    currentlyLogging: false,
    startLogging: (_path: string, _options?: unknown) =>
      Promise.reject(
        new Error("Domicile's engine doesn't keep a net log for the app yet"),
      ),
    stopLogging: () => Promise.resolve(),
  };

  readonly extensions = EXTENSIONS;
  readonly getAllExtensions = EXTENSIONS.getAllExtensions;
  readonly getExtension = EXTENSIONS.getExtension;
  readonly loadExtension = EXTENSIONS.loadExtension;
  readonly removeExtension = EXTENSIONS.removeExtension;

  #spellCheckEnabled = true;
  #spellCheckLanguages = ["en-US"];
  readonly #spellCheckWords = new Set<string>();
  #preloads: PreloadScript[] = [];
  /** The ids setPreloads registered, which its next call replaces. */
  #setPreloadIds = new Set<string>();

  /**
   * The engine checks spelling in its pages as the desktop's browser does,
   * so what the app sets here is kept for it to read back, not applied.
   */
  setSpellCheckerEnabled(enabled: boolean) {
    this.#spellCheckEnabled = enabled;
  }

  isSpellCheckerEnabled() {
    return this.#spellCheckEnabled;
  }

  get spellCheckerEnabled() {
    return this.#spellCheckEnabled;
  }

  set spellCheckerEnabled(enabled: boolean) {
    this.#spellCheckEnabled = enabled;
  }

  setSpellCheckerLanguages(languages: readonly string[]) {
    this.#spellCheckLanguages = [...languages];
  }

  getSpellCheckerLanguages() {
    return [...this.#spellCheckLanguages];
  }

  get availableSpellCheckerLanguages() {
    return [...this.#spellCheckLanguages];
  }

  setSpellCheckerDictionaryDownloadURL(_url: string): void {
    // Nothing to do on Domicile: see above.
  }

  addWordToSpellCheckerDictionary(word: string) {
    this.#spellCheckWords.add(word);
    return true;
  }

  removeWordFromSpellCheckerDictionary(word: string) {
    return this.#spellCheckWords.delete(word);
  }

  listWordsInSpellCheckerDictionary() {
    return Promise.resolve([...this.#spellCheckWords]);
  }

  /**
   * A request from the main process with this session's cookies, as
   * Electron's goes out with them, keeping the cookies it sets. One in a
   * scheme the app handles goes to its handler.
   */
  fetch(input: string | Request, init?: SessionRequestInit) {
    return this.#send(input, init);
  }

  async #send(input: string | Request, init?: SessionRequestInit) {
    const url = typeof input === "string" ? input : input.url;
    const handler =
      init?.bypassCustomProtocolHandlers === true
        ? undefined
        : this.#handlerFor(url);
    return handler === undefined
      ? await this.#sendOut(input, init)
      : await handledBy(
          handler,
          typeof input === "string"
            ? new Request(input, init)
            : new Request(input, init),
        );
  }

  async #sendOut(input: string | Request, init?: RequestInit) {
    const request =
      typeof input === "string"
        ? new Request(input, init)
        : new Request(input, init);
    if (!request.headers.has("user-agent")) {
      request.headers.set("user-agent", this.getUserAgent());
    }
    const origin = request.headers.get("origin") ?? undefined;
    return await this.#fetch(request, bodyKept(request, init), {
      // As Electron's, which has no origin to compare without the header.
      credentials:
        request.credentials === "same-origin" && origin === undefined
          ? "include"
          : request.credentials,
      from: [],
      origin,
      url: request.url,
    });
  }

  /**
   * Sends `request`, whose cookies go as `asked` says, then where it
   * redirects, each with the cookies the last one set. `kept` is its body, for
   * a redirect that sends it again.
   */
  async #fetch(
    request: Request,
    kept: KeptBody | undefined,
    asked: CookieRequest,
  ): Promise<Response> {
    const follows = request.redirect === "follow";
    // The app's own, for the next: each reads the session's cookies again.
    const headers = new Headers(request.headers);
    if (!headers.has("cookie")) {
      const cookie = await cookieHeader(this, asked);
      if (cookie !== undefined) {
        request.headers.set("cookie", cookie);
      }
    }
    const response = await fetchWithFiles(
      this.#network,
      request,
      follows ? { redirect: "manual" } : undefined,
    );
    await keepCookies(this, asked, response);
    const hop = { body: kept, method: request.method, url: asked.url };
    const next = follows ? redirectOf(hop, response) : undefined;
    if (next === undefined) {
      return response;
    } else if (asked.from.length === MAX_REDIRECTS) {
      throw new Error("net::ERR_TOO_MANY_REDIRECTS");
    } else if (next.body === "streamed") {
      throw new Error(
        `${asked.url} redirects a streamed body, which can't be sent again`,
      );
    } else {
      await response.body?.cancel();
      for (const name of headersToDrop(hop, next)) {
        headers.delete(name);
      }
      return await this.#fetch(
        new Request(next.url, {
          body: await next.body?.clone().arrayBuffer(),
          headers,
          method: next.method,
          signal: request.signal,
        }),
        next.body,
        { ...asked, from: [...asked.from, asked.url], url: next.url },
      );
    }
  }

  // The engine connects directly, with no proxy from the app, and keeps its
  // own connection pools and caches.
  resolveProxy(_url: string) {
    return Promise.resolve("DIRECT");
  }

  setProxy(config: ProxyConfig) {
    return setProxy(config);
  }

  forceReloadProxyConfig() {
    return Promise.resolve();
  }

  closeAllConnections() {
    return Promise.resolve();
  }

  clearHostResolverCache() {
    return Promise.resolve();
  }

  /**
   * The engine signs in with NTLM or Kerberos only where its own policy
   * allows, as Chrome does, so the app's list changes nothing yet. Slack sets
   * one as it starts.
   */
  allowNTLMCredentialsForDomains(_domains: string): void {
    // Nothing to do on Domicile: see above.
  }

  /** The engine writes a page's storage out itself. */
  flushStorageData(): void {
    // Nothing to do on Domicile: see above.
  }

  getCacheSize() {
    return Promise.resolve(0);
  }

  /** Opens connections to `url` early, in the session's network. */
  preconnect(options: { url: string; numSockets?: number }) {
    this.#calls.preconnect(options);
  }

  isPersistent() {
    const partition = partitions.get(this) ?? "";
    return partition === "" || partition.startsWith("persist:");
  }

  /**
   * A frame preload runs in each page of the session the app opens from
   * then on, before the page's own, as each window's preload does.
   */
  registerPreloadScript(script: PreloadScriptRegistration) {
    const id = script.id ?? randomUUID();
    if (this.#preloads.some((each) => each.id === id)) {
      throw new Error(
        `a preload script ${JSON.stringify(id)} is already registered`,
      );
    } else if (!isAbsolute(script.filePath)) {
      throw new Error(
        `a preload script's filePath must be absolute, not ${script.filePath}`,
      );
    } else if (script.type === "service-worker") {
      throw new Error(
        "Domicile's engine runs no preload in service workers yet",
      );
    } else if (
      [
        script.matches,
        script.excludeMatches,
        script.includeGlobs,
        script.excludeGlobs,
      ].some((patterns) => patterns !== undefined)
    ) {
      throw new Error(
        "Domicile's engine runs a session's preloads in every page, so it can't match them yet",
      );
    }
    this.#preloads = [
      ...this.#preloads,
      { filePath: script.filePath, id, type: script.type },
    ];
    return id;
  }

  unregisterPreloadScript(id: string) {
    if (!this.#preloads.some((each) => each.id === id)) {
      throw new Error(`no preload script ${JSON.stringify(id)} is registered`);
    }
    this.#preloads = this.#preloads.filter((each) => each.id !== id);
    this.#setPreloadIds.delete(id);
  }

  getPreloadScripts() {
    return this.#preloads.map((script) => ({ ...script }));
  }

  /** Electron's older form: the frame preloads it last set. */
  setPreloads(preloads: readonly string[]) {
    for (const id of this.#setPreloadIds) {
      this.unregisterPreloadScript(id);
    }
    this.#setPreloadIds = new Set(
      preloads.map((filePath) =>
        this.registerPreloadScript({ filePath, type: "frame" }),
      ),
    );
  }

  getPreloads() {
    return framePreloadsOf(this);
  }

  /** Where the engine keeps the session's data; null for one in memory. */
  getStoragePath() {
    if (this.isPersistent()) {
      const path = storagePaths.get(this);
      if (path === undefined) {
        throw new Error(
          `the engine hasn't named session ${JSON.stringify(sessionPartition(this))}'s storage path yet`,
        );
      } else {
        return path;
      }
    } else {
      return null;
    }
  }

  get storagePath() {
    return this.getStoragePath();
  }

  setCodeCachePath(path: string) {
    this.#calls.setCodeCachePath(path);
  }

  clearCodeCaches(options: { urls?: readonly string[] }) {
    return this.#calls.clearCodeCaches(options);
  }

  clearData(options?: ClearDataOptions) {
    return this.#calls.clearData(options);
  }

  clearAuthCache() {
    return this.#calls.clearAuthCache();
  }

  resolveHost(host: string, options?: ResolveHostOptions) {
    return this.#calls.resolveHost(host, options);
  }

  clearSharedDictionaryCache() {
    return this.#calls.clearSharedDictionaryCache();
  }

  clearSharedDictionaryCacheForIsolationKey(key: SharedDictionaryIsolationKey) {
    return this.#calls.clearSharedDictionaryCacheForIsolationKey(key);
  }

  getSharedDictionaryInfo(key: SharedDictionaryIsolationKey) {
    return this.#calls.getSharedDictionaryInfo(key);
  }

  getSharedDictionaryUsageInfo() {
    return this.#calls.getSharedDictionaryUsageInfo();
  }

  /**
   * A blob's data, by the UUID a request's uploadData names. The engine's
   * webRequest names no blob, so there is none the app could ask for.
   */
  getBlobData(identifier: string): Promise<Buffer> {
    return Promise.reject(
      new Error(
        `no blob ${identifier}: Domicile's engine names no blob to the app`,
      ),
    );
  }

  // The engine's own checks stand: an app's handlers for certificates and
  // devices aren't asked, so nothing is let through that wouldn't be.
  setCertificateVerifyProc(_proc: unknown): void {
    // Nothing to do on Domicile: see above.
  }
  setDevicePermissionHandler(_handler: unknown): void {
    // Nothing to do on Domicile: see above.
  }
  setBluetoothPairingHandler(_handler: unknown): void {
    // Nothing to do on Domicile: see above.
  }
  setUSBProtectedClassesHandler(_handler: unknown): void {
    // Nothing to do on Domicile: see above.
  }

  /**
   * Takes what the engine's own TLS already does: TLS 1.2 and up, with its own
   * ciphers. WebCord asks for that. Throws on anything narrower, so an app
   * never believes it has it.
   */
  setSSLConfig(config: SSLConfig): void {
    const { disabledCipherSuites = [], maxVersion, minVersion } = config;
    if (
      minVersion === "tls1.3" ||
      (maxVersion !== undefined && maxVersion !== "tls1.3") ||
      disabledCipherSuites.length > 0
    ) {
      throw new Error(
        `Domicile's engine takes TLS 1.2 and 1.3 with its own ciphers, and can't narrow them for an app: ${JSON.stringify(config)}`,
      );
    }
  }

  setPermissionRequestHandler(handler: PermissionRequestHandler | null) {
    this.#permissions.setPermissionRequestHandler(handler);
  }

  setPermissionCheckHandler(handler: PermissionCheckHandler | null) {
    this.#permissions.setPermissionCheckHandler(handler);
  }

  /** The desktop's picker answers instead: see desktop-capturer.ts. */
  setDisplayMediaRequestHandler(
    handler: DisplayMediaRequestHandler | null,
    options?: { useSystemPicker?: boolean },
  ) {
    setDisplayMediaRequestHandler(handler, options);
  }

  clearStorageData(options?: ClearStorageDataOptions) {
    return this.#calls.clearStorageData(options);
  }

  clearCache() {
    return this.#calls.clearCache();
  }

  setUserAgent(userAgent: string, acceptLanguages?: string) {
    this.#calls.setUserAgent(userAgent, acceptLanguages);
  }

  getUserAgent() {
    return this.#calls.getUserAgent();
  }
}

/** What `handler` answers the app's own `request`, as `fetch` gives it. */
const handledBy = async (handler: ProtocolHandler, request: Request) => {
  const response = await handler(request);
  if (response.type === "error") {
    const { protocol } = new URL(request.url);
    throw new TypeError(
      `fetch failed: the ${protocol} handler answered with a network error`,
    );
  } else {
    return response;
  }
};

/** A request's body, as a copy of the request, or one that is sent only once. */
type KeptBody = ReturnType<Request["clone"]> | "streamed";

/** `request`'s body, to send again. Node takes a stream's only with a `duplex`. */
const bodyKept = (
  request: Request,
  init: RequestInit | undefined,
): KeptBody | undefined => {
  if (request.body === null) {
    return undefined;
  } else {
    return init !== undefined && "duplex" in init
      ? "streamed"
      : request.clone();
  }
};

/** The Electron partition `session` was made for, "" the app's own. */
export const sessionPartition = (session: Session) => {
  const partition = partitions.get(session);
  if (partition === undefined) {
    throw new Error("every Session is made by createSessions");
  } else {
    return partition;
  }
};

/**
 * Electron's `session` module for an app whose protocols are `protocols`,
 * whose webRequest listeners are `webRequests`, whose session calls go
 * through `calls` and whose permission handlers are `permissions`. `created`
 * hears each session as it is made, for `app`'s `session-created`.
 */
export const createSessions = (
  protocols: ReturnType<typeof createProtocols>,
  webRequests: ReturnType<typeof createWebRequests>,
  calls: ReturnType<typeof createSessionCalls>,
  permissions: ReturnType<typeof createPermissions>,
  created: (session: Session) => void,
  network: Network,
) => {
  const made = new Map<string, Session>();
  /** The engine's dictionaries loaded so far, which every session checks with. */
  const dictionaries = new Set<string>();
  const fromPartition = (partition: string) => {
    const found = made.get(partition);
    if (found === undefined) {
      const session = new Session(
        partition,
        protocols.forSession(partition),
        (url) => protocols.handlerFor(partition, url),
        webRequests.forSession(partition),
        calls.forSession(partition),
        permissions.forSession(partition),
        network,
      );
      made.set(partition, session);
      created(session);
      // After the app's listeners, as Electron loads a session's dictionaries
      // once it is made. Those loaded later each session hears as they load.
      const loaded = [...dictionaries];
      setImmediate(() => {
        for (const language of loaded) {
          session.emit(
            "spellcheck-dictionary-initialized",
            eventOf(),
            language,
          );
        }
      });
      return session;
    } else {
      return found;
    }
  };
  /**
   * The persistent session named by `path`. The engine keeps its storage in
   * the app's profile, as every session's, rather than at `path`.
   */
  const fromPath = (path: string, _options?: { cache?: boolean }) => {
    if (isAbsolute(path)) {
      return fromPartition(`persist:${path}`);
    } else {
      throw new Error("An absolute path is required");
    }
  };
  const madeNamed = (name: string) => {
    const session = made.get(name);
    if (session === undefined) {
      throw new Error(
        `the engine named session ${JSON.stringify(name)}, which the app never made`,
      );
    } else {
      return session;
    }
  };
  /** Fires `preconnect` on the session a page's resource hint was in. */
  const heardPreconnect = (preconnect: IncomingPreconnect) => {
    madeNamed(preconnect.session).emit(
      "preconnect",
      eventOf(),
      preconnect.url,
      preconnect.allow_credentials,
    );
  };
  /**
   * Fires `spellcheck-dictionary-initialized` on every session, as the app's
   * sessions share the engine's dictionaries.
   */
  const heardDictionary = ({ language }: { readonly language: string }) => {
    dictionaries.add(language);
    for (const session of made.values()) {
      session.emit("spellcheck-dictionary-initialized", eventOf(), language);
    }
  };
  /** Passes `event` to the service workers of the session it names. */
  const heardServiceWorker = (event: ServiceWorkerEvent) => {
    const session = made.get(event.session);
    const watching =
      session === undefined ? undefined : watchedWorkers.get(session);
    if (watching === undefined) {
      throw new Error(
        `the engine reported a service worker of session ${JSON.stringify(event.session)}, which watches none`,
      );
    }
    watching.heard(event);
  };
  return {
    defaultSession: fromPartition(""),
    fromPartition,
    fromPath,
    heardDictionary,
    heardPreconnect,
    heardServiceWorker,
  };
};

/**
 * Has `page`, one of `session`'s, emulate the session's network conditions
 * from now on, until the returned stop.
 */
export const followNetworkEmulation = (
  session: Session,
  page: { readonly set: (method: PageMethod) => void },
) => {
  const emulation = emulations.get(session);
  if (emulation === undefined) {
    throw new Error("every Session is made by createSessions");
  } else {
    return emulation.follow(page);
  }
};

/** Electron's `Event` for a session's events, which nothing prevents. */
const eventOf = () => ({ preventDefault: () => undefined });

/** The frame preloads `session` runs in each page, in order. */
export const framePreloadsOf = (session: Session) =>
  session
    .getPreloadScripts()
    .filter(({ type }) => type === "frame")
    .map(({ filePath }) => filePath);

/** Asks the engine where `session` keeps its data, for getStoragePath. */
export const learnStoragePath = async (session: Session) => {
  const calls = sessionCalls.get(session);
  if (calls === undefined) {
    throw new Error("every Session is made by createSessions");
  } else if (session.isPersistent()) {
    storagePaths.set(session, await calls.storagePath());
  }
};
