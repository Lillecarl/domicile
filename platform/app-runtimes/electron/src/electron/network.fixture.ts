// The network a test's Electron modules reach: the test runner's own, as the
// app hands over its realm's.

import type { Network } from "./network.ts";

export const NETWORK: Network = {
  connect: (url, options) =>
    // Node's and Bun's take the handshake's headers, as browsers' can't.
    new WebSocket(url, options as unknown as string[]),
  fetch: async (input, init) => await fetch(input, init),
};
