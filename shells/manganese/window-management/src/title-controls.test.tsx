import { describe, expect, it } from "bun:test";

import { DEFAULT_TITLE_CONTROLS, titleControlsOf } from "./title-controls";

describe("titleControlsOf", () => {
  it("keeps manganese's controls where the config names none", () => {
    const pin = <button type="button">Pin</button>;

    expect(titleControlsOf({ always: [pin] }, { end: [] })).toStrictEqual({
      tab: { always: [pin], onHover: DEFAULT_TITLE_CONTROLS.tab.onHover },
      tabRail: {
        afterTabs: DEFAULT_TITLE_CONTROLS.tabRail.afterTabs,
        end: [],
      },
    });
  });
});
