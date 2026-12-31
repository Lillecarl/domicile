import { z } from "zod";

import type { Hardware } from "./hardware";
import { issueSchema } from "./verify";

type Target = { issue: number; text: string };

/** A change to one check's log. */
export type LogEdit =
  | (Target & {
      edit: "add";
      hardware: string;
      note: string;
      result: "failed" | "passed";
      version: string;
    })
  | (Target & { edit: "skip" })
  | (Target & { edit: "note"; line: string; note: string })
  | (Target & { edit: "remove"; line: string });

/** The issue as saved, with a `warning` when it needs a look; or why it wasn't. */
export type Saved = z.infer<typeof savedSchema>;

export const saveEdit = async (edit: LogEdit) => post("log", edit);

export const saveHardware = async (hardware: Hardware) =>
  post("hardware", hardware);

const post = async (route: string, input: unknown): Promise<Saved> => {
  const answer = await fetch(`/api/verify/${route}`, {
    body: JSON.stringify(input),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
  // The route answers in JSON; a crash or a proxy's error page doesn't.
  return answer.headers.get("Content-Type")?.startsWith("application/json")
    ? savedSchema.parse(await answer.json())
    : { error: `Couldn't save (${String(answer.status)})` };
};

const savedSchema = z.union([
  z.object({ error: z.string() }),
  z.object({
    error: z.undefined().optional(),
    issue: issueSchema,
    warning: z.string().optional(),
  }),
]);
