import { describe, expect, it } from "bun:test";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import type { PortalAnswer } from "@domicile-desktop/sdk/portal";
import { PortalAnswer as Answer } from "@domicile-desktop/sdk/portal";
import { act, render, renderHook, screen } from "@testing-library/react";

import { DomicileProvider } from "./domicile-provider";
import {
  useBoundShortcuts,
  useCapturing,
  usePortalRequests,
  usePortalWallpaper,
} from "./portals";

const push = (fake: FakeDomicileHost, line: object): void => {
  fake.dispatch("portalrequests", {
    data: JSON.stringify({ items: [], type: "portal_requests", ...line }),
  });
};

const access = (id: number) => ({
  app_id: `org.example.App${id}`,
  body: {
    body: "",
    destructive: false,
    grant_label: "Allow",
    subtitle: "",
    title: "?",
  },
  id,
  kind: "access",
});

const Shows = () => {
  const capturing = useCapturing();
  const shortcuts = useBoundShortcuts();
  const wallpaper = usePortalWallpaper();
  return (
    <span>
      {capturing === undefined
        ? "waiting"
        : [
            capturing.length,
            shortcuts?.map(({ chord }) => chord).join(","),
            wallpaper?.background,
          ].join(" ")}
    </span>
  );
};

describe("the portal hooks", () => {
  it("are undefined until the compositor's first push, then each push's", () => {
    const fake = new FakeDomicileHost();
    render(
      <DomicileProvider domicile={fake.domicile}>
        <Shows />
      </DomicileProvider>,
    );
    expect(screen.getByText("waiting")).toBeInTheDocument();

    act(() => {
      push(fake, {
        shortcuts: [{ app_id: "org.example.App", chord: "Meta+p", id: 3 }],
        wallpaper: { background: "/w.png" },
      });
    });

    expect(screen.getByText("0 Meta+p /w.png")).toBeInTheDocument();
  });
});

describe("usePortalRequests", () => {
  it("is empty until the compositor's first push", () => {
    const fake = new FakeDomicileHost();
    const { result } = renderHook(() => usePortalRequests(fake.domicile));
    expect(result.current).toEqual([]);
  });

  it("lists the open requests oldest first, dropping each once it is gone", () => {
    const fake = new FakeDomicileHost();
    const { result } = renderHook(() => usePortalRequests(fake.domicile));

    act(() => {
      push(fake, { items: [access(1), access(2)] });
    });
    expect(result.current.map(({ id }) => id)).toEqual([1, 2]);

    act(() => {
      push(fake, { items: [access(2)] });
    });
    expect(result.current.map(({ id }) => id)).toEqual([2]);
  });

  it("binds each request's answer to its id", async () => {
    const fake = new FakeDomicileHost();
    const { portals } = fake.domicile;
    const answered = new Promise<[number, PortalAnswer]>((resolve) => {
      const domicile = {
        portals: {
          answer: (id: number, answer: PortalAnswer) => {
            resolve([id, answer]);
          },
          on: portals.on,
          get requests() {
            return portals.requests;
          },
        },
      };
      const { result } = renderHook(() => usePortalRequests(domicile));
      act(() => {
        push(fake, { items: [access(1), access(2)] });
      });
      const [, second] = result.current;
      if (second === undefined) {
        throw new Error("the second request is not open");
      } else {
        second.answer(Answer.Access());
      }
    });
    expect(await answered).toEqual([2, Answer.Access()]);
  });
});
