/**
 * The network of the app's realm, which Electron's `net`, `session.fetch`,
 * `WebSocket` and `http` protocols send the app's requests with, to any
 * address (host-hand-offs.ts's `appNetwork`). The host's own `fetch` and
 * `WebSocket` reach only what its policy names.
 */
export type Network = {
  /** `new WebSocket(url, options)`, with the headers Node's takes. */
  readonly connect: (
    url: string,
    options: {
      readonly headers: Record<string, string>;
      readonly protocols: string | string[] | undefined;
    },
  ) => WebSocket;
  readonly fetch: (
    input: string | URL | Request,
    init?: RequestInit,
  ) => Promise<Response>;
};
