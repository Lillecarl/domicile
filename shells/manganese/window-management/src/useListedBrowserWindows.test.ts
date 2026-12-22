import { describe, expect, it } from "bun:test";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import { act, renderHook } from "@testing-library/react";

import {
  useAgentsOpenedWindows,
  useCaptured,
  useDiscarded,
} from "./useListedBrowserWindows";
import { browserWindowId } from "./window";

describe("useCaptured", () => {
  it("follows the engine's capture of a browser window's page", () => {
    const fake = new FakeDomicileHost();
    fake.domicile.browser.open("https://example.com");
    const { result } = renderHook(() => useCaptured(fake.domicile, "1"));
    expect(result.current).toBe(false);

    act(() => {
      fake.captureBrowser("1");
    });
    expect(result.current).toBe(true);

    act(() => {
      fake.captureBrowser("1", false);
    });
    expect(result.current).toBe(false);
  });

  it("is false for an app window, which the engine does not capture", () => {
    const fake = new FakeDomicileHost();
    fake.domicile.browser.open("https://example.com");
    fake.captureBrowser("1");

    const { result } = renderHook(() => useCaptured(fake.domicile, undefined));

    expect(result.current).toBe(false);
  });
});

describe("useDiscarded", () => {
  // A hidden tab's card draws no picture of a discarded page, which would
  // load it again.
  it("follows the engine unloading a browser window's page", () => {
    const fake = new FakeDomicileHost();
    fake.domicile.browser.open("https://example.com");
    const { result } = renderHook(() => useDiscarded(fake.domicile, "1"));
    expect(result.current).toBe(false);

    act(() => {
      fake.discardBrowser("1");
    });
    expect(result.current).toBe(true);

    act(() => {
      fake.discardBrowser("1", false);
    });
    expect(result.current).toBe(false);
  });
});

describe("useAgentsOpenedWindows", () => {
  it("lists the browser windows an agent opened, not the user's", () => {
    const fake = new FakeDomicileHost();
    fake.openBrowser("https://example.com", { agent: "agent-3" });
    fake.openBrowser("https://example.org");

    const { result } = renderHook(() => useAgentsOpenedWindows(fake.domicile));

    expect([...result.current]).toStrictEqual([browserWindowId("1")]);
  });

  it("lists the windows their pages opened, and the ones those opened", () => {
    const fake = new FakeDomicileHost();
    fake.openBrowser("https://example.com", { agent: "agent-3" });
    fake.openBrowser("https://example.org");
    fake.openBrowser("https://example.com/popup", { opener: "1" });
    fake.openBrowser("https://example.com/popup/2", { opener: "3" });
    fake.openBrowser("https://example.org/popup", { opener: "2" });

    const { result } = renderHook(() => useAgentsOpenedWindows(fake.domicile));

    expect([...result.current]).toStrictEqual(
      ["1", "3", "4"].map(browserWindowId),
    );
  });
});
