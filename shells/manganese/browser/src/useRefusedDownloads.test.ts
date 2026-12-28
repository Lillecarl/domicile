import { describe, expect, it } from "bun:test";
import type { SitePermission } from "@domicile-desktop/manganese-page-requests/site-permissions";
import type { PermissionRequest } from "@domicile-desktop/manganese-page-requests/usePermissionRequest";
import type { WebViewPermission } from "@domicile-desktop/sdk/webview-element";
import { act, renderHook } from "@testing-library/react";

import { useRefusedDownloads } from "./useRefusedDownloads";

const URL = "https://photos.example/album";

const asks = (
  permission: WebViewPermission,
  answers: string[] = [],
): PermissionRequest => ({
  allow: () => {
    answers.push("allow");
  },
  deny: () => {
    answers.push("deny");
  },
  dismiss: () => {
    answers.push("dismiss");
  },
  origin: "https://photos.example",
  permissions: [permission],
});

const set = (setting: SitePermission["setting"]): readonly SitePermission[] => [
  { permission: "automatic-downloads", setting },
];

/** The hook over a page that asks `request`, answered with `answer`. */
const answered = (
  answer: "allow" | "deny" | "dismiss",
  request: PermissionRequest = asks("automatic-downloads"),
  address = URL,
) => {
  const hook = renderHook(
    ({ settings, url }) => useRefusedDownloads(request, url, settings),
    { initialProps: { settings: set("ask"), url: address } },
  );
  act(() => {
    hook.result.current.request?.[answer]();
  });
  return hook;
};

describe("useRefusedDownloads", () => {
  it.each(["deny", "dismiss"] as const)(
    "says a page may not download once the user answers %s, and answers it",
    (answer) => {
      const answers: string[] = [];
      const { result } = answered(answer, asks("automatic-downloads", answers));

      expect(result.current.refused).toBe(true);
      expect(answers).toEqual([answer]);
    },
  );

  it("says so for a page with no host, such as a local file", () => {
    const { result } = answered(
      "deny",
      asks("automatic-downloads"),
      "file:///home/user/album.html",
    );

    expect(result.current.refused).toBe(true);
  });

  it("says nothing once the user allows it", () => {
    expect(answered("allow").result.current.refused).toBe(false);
  });

  it("says nothing for another permission", () => {
    const { result } = answered("deny", asks("camera"));

    expect(result.current.refused).toBe(false);
  });

  it("holds on the site's other pages, and ends on another site", () => {
    const { rerender, result } = answered("dismiss");

    rerender({ settings: set("ask"), url: "https://photos.example/other" });
    expect(result.current.refused).toBe(true);

    rerender({ settings: set("ask"), url: "https://other.example/" });
    rerender({ settings: set("ask"), url: URL });
    expect(result.current.refused).toBe(false);
  });

  it("ends once the site is allowed, as in another of its windows", () => {
    const { rerender, result } = answered("deny");

    rerender({ settings: set("allow"), url: URL });
    rerender({ settings: set("ask"), url: URL });

    expect(result.current.refused).toBe(false);
  });

  it("ends when forgotten", () => {
    const { result } = answered("dismiss");

    act(() => {
      result.current.forget();
    });

    expect(result.current.refused).toBe(false);
  });
});
