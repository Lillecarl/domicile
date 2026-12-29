// Run by Node, as the host is, for a test: says where the bytes a page sent
// lie in their ArrayBuffer, and how long that is. Node's Buffers made from
// text share one, which Bun's don't.

import { appOwned } from "./app-owned.ts";
import { fromWire, toWire } from "./wire-values.ts";

const held = [new Uint8Array([1, 2, 255]), new Uint8Array(9000)].map((sent) => {
  const { buffer, byteOffset } = appOwned(fromWire(toWire(sent))) as Buffer;
  return [byteOffset, buffer.byteLength];
});
process.stdout.write(JSON.stringify(held));
