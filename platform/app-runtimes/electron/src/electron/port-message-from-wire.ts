// Apart from wire-values.ts, which a utility process loads: zod would cost
// each one about 12 MiB.

import { z } from "zod";
import { fromWire, VALUE } from "./wire-values.ts";

const portMessage = z.strictObject({
  [VALUE]: z.tuple([
    z.literal("message"),
    z.tuple([z.unknown(), z.array(z.string())]),
  ]),
});

/** A message on a port as the engine carries it: its data and the ports' names. */
type PortMessage = { readonly data: unknown; readonly ports: string[] };

/** A port's message as a page sent it. */
export const portMessageFromWire = (value: unknown): PortMessage => {
  const sent = portMessage.safeParse(value);
  if (sent.success) {
    const [, [data, ports]] = sent.data[VALUE];
    return { data: fromWire(data), ports };
  } else {
    return { data: fromWire(value), ports: [] };
  }
};
