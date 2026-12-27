import type { NextRequest } from "next/server";
import { z } from "zod";

import { HARDWARE_ISSUE } from "../../../../dashboard/data";
import { addHardware } from "../../../../dashboard/hardware";
import { answerEdit } from "../../../../dashboard/maintainer-edit";

const inputSchema = z.object({
  name: z.string().trim().min(1),
  spec: z.string().trim().min(1),
});

/** Adds a computer to the hardware list, as the signed-in maintainer. */
export const POST = async (req: NextRequest) =>
  answerEdit(req, inputSchema, (input) => ({
    allowed: () => true,
    change: (body) => addHardware(body, input),
    issue: HARDWARE_ISSUE,
  }));
