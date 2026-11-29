// Parsing the compositor's lines to a chrome, for
// `@domicile-desktop/test-harness-e2e`, which reads the compositor's socket
// directly. Pages get typed attributes and events on the `DomicileHost` a shell
// is handed instead.
//
// The schemas are generated from the Rust `domicile-protocol` crate into
// `wire.ts`; this file only tells a known message from one a newer compositor
// added. `wire-fixture.test.ts` checks they read what Rust writes.

import { z } from "zod";

import { hostMessageSchema } from "./wire";

/** The protocol version this build speaks. Must match the Rust constant. */
export const PROTOCOL_VERSION = 1;

/** A decoded host message. */
export type HostMessage = z.infer<typeof hostMessageSchema>;

/** A host message as decoded from JSON. Same type as {@link HostMessage}. */
export type HostMessageJson = HostMessage;

/** The `type` tag of every host message this build knows how to decode. */
export type HostMessageType = HostMessage["type"];

/** Narrow a decoded host message to one variant, for a handler signature. */
export type HostMessageOf<T extends HostMessageType> = Extract<
  HostMessage,
  { type: T }
>;

// A frame without a string `type` is malformed, not unknown.
const envelopeSchema = z.looseObject({ type: z.string() });

/** The `type` each member of a union of messages, at any depth, carries. */
const typesOf = (schema: z.core.$ZodType): readonly string[] => {
  if (schema instanceof z.ZodUnion) {
    return schema.options.flatMap((option) => typesOf(option));
  } else if (schema instanceof z.ZodObject) {
    const type = schema.shape.type;
    return type instanceof z.ZodLiteral
      ? [...type.values].filter((value) => typeof value === "string")
      : [];
  } else {
    return [];
  }
};

const KNOWN_TYPES: ReadonlySet<string> = new Set(typesOf(hostMessageSchema));

/**
 * Decode one frame of host JSON.
 *
 * @returns The typed message, or `undefined` for an unknown `type`. Throws on
 *   invalid JSON, a missing `type`, or a known `type` with a bad payload.
 */
export const parseHostMessage = (text: string): HostMessageJson | undefined => {
  const envelope = envelopeSchema.parse(JSON.parse(text));
  return KNOWN_TYPES.has(envelope.type)
    ? hostMessageSchema.parse(envelope)
    : undefined;
};
