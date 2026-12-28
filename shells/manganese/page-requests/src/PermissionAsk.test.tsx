import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setSystemTime,
} from "bun:test";
import type { WebViewPermission } from "@domicile-desktop/sdk/webview-element";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PermissionAsk } from "./PermissionAsk";
import type { PermissionRequest } from "./usePermissionRequest";

/** A request for `permission`, recording its answers. */
const requestFor = (
  answers: string[],
  permission: WebViewPermission,
): PermissionRequest => ({
  allow: () => {
    answers.push(`allow ${permission}`);
  },
  deny: () => {
    answers.push(`deny ${permission}`);
  },
  dismiss: () => {
    answers.push(`dismiss ${permission}`);
  },
  origin: "https://call.example",
  permissions: [permission],
});

/** When a question is asked, on a clock that stands still. */
const ASKED_AT = Date.UTC(2026, 0, 1);
beforeEach(() => {
  setSystemTime(ASKED_AT);
});
afterEach(() => {
  setSystemTime();
});

describe("PermissionAsk", () => {
  // A page can have its user double-click where the button will be.
  it("takes no yes until it could be read, and no at once", async () => {
    const answers: string[] = [];
    render(
      <PermissionAsk
        asker="call.example"
        request={requestFor(answers, "camera")}
      />,
    );
    const allow = screen.getByRole("button", { name: "Allow" });

    setSystemTime(ASKED_AT + 499);
    await userEvent.click(allow);
    expect(answers).toStrictEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Block" }));
    expect(answers).toStrictEqual(["deny camera"]);

    setSystemTime(ASKED_AT + 500);
    await userEvent.click(allow);
    expect(answers).toStrictEqual(["deny camera", "allow camera"]);
  });

  it("takes no yes to a request that just took another's place", async () => {
    const answers: string[] = [];
    const { rerender } = render(
      <PermissionAsk
        asker="call.example"
        request={requestFor(answers, "notifications")}
      />,
    );
    setSystemTime(ASKED_AT + 2000);
    rerender(
      <PermissionAsk
        asker="call.example"
        request={requestFor(answers, "camera")}
      />,
    );
    const allow = screen.getByRole("button", { name: "Allow" });

    await userEvent.click(allow);
    expect(answers).toStrictEqual([]);

    setSystemTime(ASKED_AT + 2500);
    await userEvent.click(allow);
    expect(answers).toStrictEqual(["allow camera"]);
  });
});
