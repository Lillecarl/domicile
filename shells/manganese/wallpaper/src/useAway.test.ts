import { describe, expect, it } from "bun:test";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import { act, renderHook } from "@testing-library/react";

import { useAway } from "./useAway";

/** A fake host whose compositor a test speaks for. */
const client = () => {
  const fake = new FakeDomicileHost();
  return {
    /** A line from the compositor to the page's system calls. */
    answers: async (line: object) => {
      await act(async () => {
        fake.dispatch("system", { data: JSON.stringify(line) });
        await Promise.resolve();
      });
    },
    domicile: fake.domicile,
    /** The system calls the hook made, as the compositor reads them. */
    get system() {
      return fake.calls
        .filter(([method]) => method === "callSystem")
        .map(([, id, request]) => [id, JSON.parse(String(request))]);
    },
  };
};

/** The hook on a host whose idle watch has started. */
const watching = async () => {
  const host = client();
  const hook = renderHook(() => useAway(host.domicile));
  await host.answers({
    id: 1,
    reply: { kind: "started" },
    type: "system_reply",
  });
  return { hook, host };
};

/** What the compositor sends as the desk goes idle or comes back. */
const idle = (value: boolean) => ({
  event: { idle: value, kind: "idle" },
  id: 1,
  type: "system_event",
});

describe("useAway", () => {
  it("watches for a minute without anybody at the desk", async () => {
    // As long as a photograph shows: a desk left alone that long would
    // otherwise crossfade unseen.
    const { host } = await watching();

    expect(host.system[0]).toStrictEqual([
      1,
      { call: "idle_after", seconds: 60 },
    ]);
  });

  it("is present until the compositor says otherwise, both ways round", async () => {
    const { host, hook } = await watching();
    expect(hook.result.current).toBe(false);

    await host.answers(idle(true));
    expect(hook.result.current).toBe(true);

    await host.answers(idle(false));
    expect(hook.result.current).toBe(false);
  });

  it("stops watching once the wallpaper goes", async () => {
    const { host, hook } = await watching();

    hook.unmount();

    expect(host.system[1]).toStrictEqual([1, { call: "unwatch" }]);
  });
});
