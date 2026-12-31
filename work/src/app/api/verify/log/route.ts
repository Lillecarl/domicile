import type { NextRequest } from "next/server";
import { z } from "zod";

import { VERIFY_LABEL } from "../../../../dashboard/github-auth";
import type { Skip, Tested } from "../../../../dashboard/log";
import { addEntry, noteEntry, removeEntry } from "../../../../dashboard/log";
import { answerEdit } from "../../../../dashboard/maintainer-edit";

const check = { issue: z.number().int(), text: z.string().min(1) };
const inputSchema = z.discriminatedUnion("edit", [
  z.object({
    ...check,
    edit: z.literal("add"),
    hardware: z.string().trim().min(1),
    note: z.string(),
    result: z.enum(["passed", "failed"]),
    version: z.string().trim().min(1),
  }),
  z.object({ ...check, edit: z.literal("skip") }),
  z.object({
    ...check,
    edit: z.literal("note"),
    line: z.string(),
    note: z.string(),
  }),
  z.object({ ...check, edit: z.literal("remove"), line: z.string() }),
]);

/**
 * Edits one check's log in a `verify stable` issue: adds a result, tested by
 * hand by whoever is signed in, skips it, sets an entry's note, or removes an entry.
 */
export const POST = async (req: NextRequest) =>
  answerEdit(req, inputSchema, (input, who) => ({
    allowed: (labels) => labels.includes(VERIFY_LABEL),
    change: (body) => edited(body, input, who),
    issue: input.issue,
  }));

const edited = (
  body: string,
  input: z.infer<typeof inputSchema>,
  who: string,
) => {
  switch (input.edit) {
    case "add": {
      const { hardware, note, result, version } = input;
      const entry: Tested = {
        at: new Date().toISOString(),
        hardware,
        how: "hand",
        note,
        result,
        version,
        who,
      };
      return addEntry(body, input.text, entry);
    }
    case "skip": {
      const skip: Skip = {
        at: new Date().toISOString(),
        note: "",
        result: "skipped",
        who,
      };
      return addEntry(body, input.text, skip);
    }
    case "note":
      return noteEntry(body, input.text, input.line, input.note);
    case "remove":
      return removeEntry(body, input.text, input.line);
  }
};
