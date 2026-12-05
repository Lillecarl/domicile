// The compositor's answers to a system call, as a `system` event's `data`
// carries them. See docs/SHELL-SYSTEM-ACCESS.md. Their schemas are generated
// in `system-wire-schemas.ts`; a page hears only these three.

import { z } from "zod";

import {
  systemEndLineSchema,
  systemEventLineSchema,
  systemReplyLineSchema,
} from "./system-wire-schemas";

const systemMessageSchema = z.discriminatedUnion("type", [
  systemReplyLineSchema,
  systemEventLineSchema,
  systemEndLineSchema,
]);

export type SystemReplyMessage = z.infer<typeof systemReplyLineSchema>;
export type SystemEventMessage = z.infer<typeof systemEventLineSchema>;
export type SystemEndMessage = z.infer<typeof systemEndLineSchema>;
export type SystemMessage = z.infer<typeof systemMessageSchema>;

/**
 * Decode one `system` event's line. Throws on anything else: the engine
 * relays only these three types, so another is a bug.
 */
export const parseSystemMessage = (text: string): SystemMessage =>
  systemMessageSchema.parse(JSON.parse(text));
