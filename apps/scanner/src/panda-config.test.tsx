import { afterEach, describe, expect, it } from "bun:test";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import { mount } from "@domicile-desktop/sdk-react/mount";
import { act } from "@testing-library/react";

import config from "../panda.config";

/** The rule that leaves only the pages printed on paper. */
const HIDES_THE_REST = "body > :not([data-print])";

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe("Scanner's panda config", () => {
  // The app's element has an inline `display`, which beats a plain rule.
  it("keeps the app itself off the paper", () => {
    const { display } = config.globalCss["@media print"][HIDES_THE_REST];
    const style = document.createElement("style");
    // As on paper: the test's page is on a screen.
    style.textContent = `${HIDES_THE_REST} { display: ${display}; }`;
    document.head.append(style);
    act(() => {
      mount(() => <p>Arrange pages</p>)(
        document.body,
        new FakeDesktop().domicile,
      );
    });
    const [app] = document.body.children;
    expect(app).toHaveTextContent("Arrange pages");
    expect(app).not.toBeVisible();
  });
});
