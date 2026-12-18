import { describe, expect, it } from "bun:test";
import { Err, Ok } from "@cprussin/option-result";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";

import { isAbsent } from "./watch-presence";

describe(isAbsent, () => {
  it("hides an item until its hardware is found, and when the look fails shows it", () => {
    expect(isAbsent(undefined)).toBe(true);
    expect(isAbsent(Ok(false))).toBe(true);
    expect(isAbsent(Ok(true))).toBe(false);
    expect(
      isAbsent(Err({ kind: SystemErrorKind.Other, message: "unreadable" })),
    ).toBe(false);
  });
});
