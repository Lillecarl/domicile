import { describe, expect, it } from "bun:test";

import { css } from "../../styled-system/css";
import { textEntryStyles } from "./text-entry";

describe("a control's text box", () => {
  it("leaves room under its placeholder for the tails of its letters", () => {
    expect(textEntryStyles.split(" ")).toContain(
      css({ "&::placeholder": { paddingBlockEnd: 0.5 } }),
    );
  });
});
