import { describe, expect, it } from "bun:test";
import type { PortalsHost } from "@domicile-desktop/sdk/desktop/portals";
import { portals } from "@domicile-desktop/sdk/desktop/portals";
import {
  fakeDesktop,
  installedApp,
} from "@domicile-desktop/system-apps/fake-desktop";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Sharing } from "./Sharing";

// Created outside render, since a new domicile reads again.
const DOMICILE = fakeDesktop({}, undefined, undefined, {
  icons: { zoom: "data:image/svg+xml;base64,PHN2Zy8+" },
  installed: [
    installedApp("org.gnome.TextEditor.desktop", "Text Editor"),
    installedApp("us.zoom.Zoom.desktop", "Zoom", { icon: "zoom" }),
  ],
});

/** A desktop that pushes `portal_requests` lines and records answers. */
class FakeHost {
  readonly answers: [id: number, answer: unknown][] = [];
  readonly #listeners = new Set<(event: MessageEvent<string>) => void>();

  answerPortalRequest(id: number, answer: string): void {
    this.answers.push([id, JSON.parse(answer)]);
  }

  addEventListener(
    _type: "portalrequests",
    listener: (event: MessageEvent<string>) => void,
  ): void {
    this.#listeners.add(listener);
  }

  removeEventListener(
    _type: "portalrequests",
    listener: (event: MessageEvent<string>) => void,
  ): void {
    this.#listeners.delete(listener);
  }

  capture(capturing: readonly object[]): void {
    const data = JSON.stringify({
      capturing,
      items: [],
      type: "portal_requests",
    });
    act(() => {
      for (const listener of this.#listeners) {
        listener(new MessageEvent("portalrequests", { data }));
      }
    });
  }
}

/** The desktop the indicator reads: `host`'s captures and `DOMICILE`'s entries. */
const sharing = (host: FakeHost) => ({
  ...DOMICILE,
  portals: portals(host as unknown as PortalsHost, {
    agents: () => {
      throw new Error("the bar lists no remembered agents");
    },
    forgetAgent: () => {
      throw new Error("the bar forgets no agents");
    },
  }),
});

const ZOOM = {
  app_id: "us.zoom.Zoom",
  body: {
    sources: [
      {
        app_id: "org.gnome.TextEditor",
        id: "app-3",
        title: "Notes",
        type: "window",
      },
      { app_id: "", id: "app-4", title: "", type: "window" },
      { id: "7", title: "Meet", type: "browser_window" },
      { description: "Dell Inc. DELL U2720Q", name: "DP-1", type: "monitor" },
      { description: "", name: "drm-2", type: "monitor" },
      { type: "desk" },
      {
        monitor: { description: "Dell Inc. DELL U2720Q", name: "DP-1" },
        position: [0, 0],
        size: [300, 200],
        type: "region",
      },
      { position: [-500, 0], size: [10, 10], type: "region" },
    ],
  },
  id: 5,
  kind: "screen_cast",
};

/** Zoom sharing `sources` alone. */
const zoomSharing = (...sources: object[]) => ({
  ...ZOOM,
  body: { sources },
});

const DELL = {
  description: "Dell Inc. DELL U2720Q",
  name: "DP-1",
  type: "monitor",
};

const REMOTE = {
  app_id: "org.example.Remote",
  body: {
    clipboard: false,
    devices: { keyboard: true, pointer: true, touchscreen: false },
  },
  id: 6,
  kind: "remote_desktop",
};

describe("Sharing", () => {
  it("shows nothing while nothing records the desktop", () => {
    const host = new FakeHost();
    render(<Sharing domicile={sharing(host)} />);
    host.capture([]);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("leaves sessions that only take input to the dialogs' indicator", () => {
    const host = new FakeHost();
    render(<Sharing domicile={sharing(host)} />);
    host.capture([REMOTE]);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  describe("the bar button", () => {
    it("names what is shared and who shares it", async () => {
      const host = new FakeHost();
      render(<Sharing domicile={sharing(host)} />);
      host.capture([zoomSharing(DELL)]);

      const button = await screen.findByRole("button", {
        name: "Sharing screen",
      });
      expect(button).toHaveTextContent("Sharing screen");
      await userEvent.hover(button);
      expect(
        await screen.findByRole("tooltip", {}, { timeout: 2000 }),
      ).toHaveTextContent("Shared with Zoom");
    });

    it("names a region over every screen as all of them", async () => {
      const host = new FakeHost();
      render(<Sharing domicile={sharing(host)} />);
      host.capture([zoomSharing({ type: "desk" })]);

      expect(
        await screen.findByRole("button", { name: "Sharing all screens" }),
      ).toBeInTheDocument();
    });

    it("counts several sources of a kind", async () => {
      const host = new FakeHost();
      render(<Sharing domicile={sharing(host)} />);
      host.capture([
        zoomSharing(
          { app_id: "", id: "app-3", title: "", type: "window" },
          { id: "7", title: "Meet", type: "browser_window" },
        ),
      ]);

      expect(
        await screen.findByRole("button", { name: "Sharing 2 windows" }),
      ).toBeInTheDocument();
    });

    it("counts sources of mixed kinds across applications", async () => {
      const host = new FakeHost();
      render(<Sharing domicile={sharing(host)} />);
      host.capture([
        zoomSharing(DELL),
        {
          ...zoomSharing({ position: [0, 0], size: [10, 10], type: "region" }),
          app_id: "org.example.Meet",
          id: 6,
        },
      ]);

      const button = await screen.findByRole("button", {
        name: "Sharing 2 things",
      });
      await userEvent.hover(button);
      expect(
        await screen.findByRole("tooltip", {}, { timeout: 2000 }),
      ).toHaveTextContent("Shared with Zoom and Meet");
    });
  });

  describe("the panel", () => {
    it("names each source and how much of it is shared", async () => {
      const host = new FakeHost();
      render(<Sharing domicile={sharing(host)} />);
      host.capture([ZOOM]);
      await userEvent.click(
        await screen.findByRole("button", { name: "Sharing 8 things" }),
      );

      const list = await screen.findByRole("list", { name: "Shared by Zoom" });
      expect(
        within(list)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual([
        "NotesText Editor",
        "Untitled windowWindow",
        "MeetBrowser window",
        "Dell Inc. DELL U2720QWhole screen · DP-1",
        "Screen drm-2Whole screen",
        "All screensEvery screen",
        "Part of Dell Inc. DELL U2720Q300 × 200",
        "Part of the desktop10 × 10",
      ]);
    });

    it("shows the sharing application's icon", async () => {
      const host = new FakeHost();
      render(<Sharing domicile={sharing(host)} />);
      host.capture([zoomSharing(DELL)]);
      await userEvent.click(
        await screen.findByRole("button", { name: "Sharing screen" }),
      );

      expect(
        within(await screen.findByText("Zoom")).getByRole("presentation"),
      ).toHaveAttribute("src", "data:image/svg+xml;base64,PHN2Zy8+");
    });

    it("stops an application sharing", async () => {
      const host = new FakeHost();
      render(<Sharing domicile={sharing(host)} />);
      host.capture([zoomSharing(DELL)]);
      await userEvent.click(
        await screen.findByRole("button", { name: "Sharing screen" }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "Stop sharing" }),
      );

      expect(host.answers).toEqual([[5, { kind: "stop" }]]);
    });
  });

  it("leaves agents to the agents item", async () => {
    const host = new FakeHost();
    render(<Sharing domicile={sharing(host)} />);
    host.capture([
      zoomSharing(DELL),
      {
        app_id: "",
        body: {
          actions: [],
          agent: "Claude Code",
          reach: { type: "windows", windows: [] },
        },
        id: 8,
        kind: "agent",
      },
    ]);

    expect(
      await screen.findByRole("button", { name: "Sharing screen" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Claude Code" }),
    ).not.toBeInTheDocument();
  });

  it("goes away when the capture ends", () => {
    const host = new FakeHost();
    render(<Sharing domicile={sharing(host)} />);
    host.capture([ZOOM]);
    host.capture([]);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
