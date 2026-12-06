/**
 * One package's policy as the gate parses it: the SDK's schema, built with
 * the gate's own zod. The schema's file imports nothing at run time, so only
 * that file, which the gate holds, decides what it accepts.
 */
import { z } from "zod";

import { policySchema } from "../../../platform/sdk/core/src/policy-schema.ts";

export const PACKAGE_POLICY = policySchema(z);
