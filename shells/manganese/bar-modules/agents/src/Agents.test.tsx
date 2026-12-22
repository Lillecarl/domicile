import { describe, expect, it } from "bun:test";
import { desktop } from "@domicile-desktop/sdk/desktop/desktop";
import type { PortalsHost } from "@domicile-desktop/sdk/desktop/portals";
import { portals } from "@domicile-desktop/sdk/desktop/portals";
import type { DomicileSeat } from "@domicile-desktop/sdk/domicile-host";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import { restOn } from "@domicile-desktop/test-support/rest-on";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Agents } from "./Agents";

/** The time the panel reads as now, so "just now" can't age while it runs. */
const NOW = Date.parse("2026-11-27T12:00:00Z");
const clock = () => NOW;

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

  capture(capturing: readonly object[], more: object = {}): void {
    const data = JSON.stringify({
      capturing,
      items: [],
      type: "portal_requests",
      ...more,
    });
    act(() => {
      for (const listener of this.#listeners) {
        listener(new MessageEvent("portalrequests", { data }));
      }
    });
  }
}

/**
 * The desktop the agents item reads: `host`'s captures, and `seats`' windows
 * and agents' seats.
 */
const sharing = (host: FakeHost, seats = new FakeDomicileHost()) => ({
  browser: desktop(seats.host).browser,
  portals: portals(host as unknown as PortalsHost, {
    agents: () => {
      throw new Error("the bar lists no remembered agents");
    },
    forgetAgent: () => {
      throw new Error("the bar forgets no agents");
    },
  }),
  seats: desktop(seats.host).seats,
  windows: desktop(seats.host).windows,
});

/** Session 8's seat, as the compositor describes it. */
const seat = (fields: Partial<DomicileSeat> = {}): DomicileSeat => ({
  askingFor: null,
  askingWhy: null,
  focused: "report",
  holds: ["report"],
  id: "agent-8",
  name: "Claude Code",
  pointerX: null,
  pointerY: null,
  taken: [],
  ...fields,
});

/** An application sharing a monitor, which is the sharing item's, not ours. */
const SCREEN_CAST = {
  app_id: "us.zoom.Zoom",
  body: {
    sources: [
      { description: "Dell Inc. DELL U2720Q", name: "DP-1", type: "monitor" },
    ],
  },
  id: 5,
  kind: "screen_cast",
};

describe("Agents", () => {
  describe("full control", () => {
    it("shows nothing with no agent in, on a desk that asks", () => {
      const host = new FakeHost();
      render(<Agents domicile={sharing(host)} />);
      host.capture([]);

      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });

    it("shows an outlined pill the whole time, with no agent in", async () => {
      const host = new FakeHost();
      render(<Agents domicile={sharing(host)} />);
      host.capture([], { agents_full_control: true });
      await userEvent.click(
        await screen.findByRole("button", { name: "Agents: full control" }),
      );

      expect(
        await screen.findByText("Agents get full control without asking"),
      ).toBeInTheDocument();
    });
  });

  describe("an agent", () => {
    const CLAUDE = {
      app_id: "",
      body: {
        actions: [
          { at_ms: NOW, said: "Clicked in Notes" },
          { at_ms: NOW - 2 * 60 * 1000, said: "Read Pull requests" },
        ],
        agent: "Claude Code",
        reach: {
          type: "windows",
          windows: [
            { id: "n1", kind: "native", title: "Notes" },
            { id: "w1", kind: "browser", title: "Pull requests" },
          ],
        },
      },
      id: 8,
      kind: "agent",
    };

    it("wears a warning when agents have full control", async () => {
      const host = new FakeHost();
      render(<Agents domicile={sharing(host)} />);
      host.capture([CLAUDE], { agents_full_control: true });
      await userEvent.click(
        await screen.findByRole("button", { name: "Claude Code" }),
      );

      expect(
        await screen.findByText(
          "Let in without asking: this desk gives agents full control.",
        ),
      ).toBeInTheDocument();
    });

    it("gets a pill of its own, named as it names itself", async () => {
      const host = new FakeHost();
      render(<Agents clock={clock} domicile={sharing(host)} />);
      host.capture([SCREEN_CAST, CLAUDE]);

      const pill = await screen.findByRole("button", { name: "Claude Code" });
      expect(
        screen.queryByRole("button", { name: "Sharing screen" }),
      ).not.toBeInTheDocument();
      await restOn(pill);
      expect(screen.getByRole("tooltip")).toHaveTextContent(
        "Claude Code can see and use Notes and Pull requests",
      );
    });

    it("lists what it reaches and did last, changes it and stops it", async () => {
      const host = new FakeHost();
      render(<Agents clock={clock} domicile={sharing(host)} />);
      host.capture([CLAUDE]);
      await userEvent.click(
        await screen.findByRole("button", { name: "Claude Code" }),
      );

      expect(
        await screen.findByText("It can see and use Notes and Pull requests."),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole("list", { name: "What Claude Code did" }))
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["Clicked in Notesjust now", "Read Pull requests2 min ago"]);
      await userEvent.click(screen.getByRole("button", { name: "Change" }));
      await userEvent.click(screen.getByRole("button", { name: "Stop" }));
      expect(host.answers).toEqual([
        [8, { kind: "change" }],
        [8, { kind: "stop" }],
      ]);
    });

    it("lists the windows it uses now, and the user takes one over", async () => {
      const host = new FakeHost();
      const seats = new FakeDomicileHost();
      seats.appear("report", { title: "Expense report" });
      seats.appear("pulls", { title: "Pull requests" });
      seats.set({ seats: [seat({ holds: ["report", "pulls"] })] });
      render(<Agents clock={clock} domicile={sharing(host, seats)} />);
      host.capture([CLAUDE]);
      await userEvent.click(
        await screen.findByRole("button", { name: "Claude Code" }),
      );

      const using = await screen.findByRole("list", {
        name: "What Claude Code is using",
      });
      expect(
        within(using)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual([
        "Expense reportTypingTake over",
        "Pull requestsPointingTake over",
      ]);
      await userEvent.click(
        within(using).getByRole("button", {
          name: "Take over Expense report",
        }),
      );
      expect(seats.calls).toContainEqual(["takeOver", "report"]);
    });

    it("lists a browser window it uses, by its page", async () => {
      const host = new FakeHost();
      const seats = new FakeDomicileHost();
      seats.openBrowser("https://example.com/canvas");
      seats.set({ seats: [seat({ focused: "1", holds: ["1"] })] });
      render(<Agents clock={clock} domicile={sharing(host, seats)} />);
      host.capture([CLAUDE]);
      await userEvent.click(
        await screen.findByRole("button", { name: "Claude Code" }),
      );

      const using = await screen.findByRole("list", {
        name: "What Claude Code is using",
      });
      expect(
        within(using)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["https://example.com/canvasTypingTake over"]);
      await userEvent.click(
        within(using).getByRole("button", {
          name: "Take over https://example.com/canvas",
        }),
      );
      expect(seats.calls).toContainEqual(["takeOver", "1"]);
    });

    it("lists the windows the user took from it, and gives one back", async () => {
      const host = new FakeHost();
      const seats = new FakeDomicileHost();
      seats.appear("report", { title: "Expense report" });
      seats.set({
        seats: [seat({ focused: null, holds: [], taken: ["report"] })],
      });
      render(<Agents clock={clock} domicile={sharing(host, seats)} />);
      host.capture([CLAUDE]);
      await userEvent.click(
        await screen.findByRole("button", { name: "Claude Code · Paused" }),
      );

      const using = await screen.findByRole("list", {
        name: "What Claude Code is using",
      });
      expect(
        within(using)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["Expense reportPaused: you're using itGive back"]);
      await userEvent.click(
        within(using).getByRole("button", {
          name: "Give Expense report back",
        }),
      );
      expect(seats.calls).toContainEqual(["giveBack", "report"]);
    });

    it("turns the pill amber and paused while the user has a window of its", async () => {
      const host = new FakeHost();
      const seats = new FakeDomicileHost();
      seats.appear("report", { title: "Expense report" });
      seats.set({ seats: [seat()] });
      render(<Agents clock={clock} domicile={sharing(host, seats)} />);
      host.capture([CLAUDE]);
      const pill = await screen.findByRole("button", { name: "Claude Code" });
      expect(pill).not.toHaveAttribute("data-paused");

      act(() => {
        seats.set({
          seats: [seat({ focused: null, holds: [], taken: ["report"] })],
        });
      });

      expect(pill).toHaveAttribute("data-paused");
      expect(pill).toHaveTextContent("Claude Code · Paused");
    });

    it("keeps its full control warning while paused", async () => {
      const host = new FakeHost();
      const seats = new FakeDomicileHost();
      seats.appear("report", { title: "Expense report" });
      seats.set({ seats: [seat()] });
      render(<Agents domicile={sharing(host, seats)} />);
      host.capture([CLAUDE], { agents_full_control: true });
      const pill = await screen.findByRole("button", { name: "Claude Code" });
      expect(pill.querySelector("[data-full-control]")).not.toBeNull();

      act(() => {
        seats.set({
          seats: [seat({ focused: null, holds: [], taken: ["report"] })],
        });
      });

      expect(pill).toHaveAttribute("data-paused");
      expect(pill.querySelector("[data-full-control]")).not.toBeNull();
    });

    it("drops no notice when the user takes a window, which its banner tells", async () => {
      const host = new FakeHost();
      const seats = new FakeDomicileHost();
      seats.appear("report", { title: "Expense report" });
      seats.set({ seats: [seat()] });
      render(<Agents clock={clock} domicile={sharing(host, seats)} />);
      host.capture([CLAUDE]);
      await screen.findByRole("button", { name: "Claude Code" });

      act(() => {
        seats.set({
          seats: [seat({ focused: null, holds: [], taken: ["report"] })],
        });
      });

      await screen.findByRole("button", { name: "Claude Code · Paused" });
      expect(screen.queryByRole("status")).toBeNull();
    });

    it("lists nothing it uses before it uses a window", async () => {
      const host = new FakeHost();
      render(<Agents clock={clock} domicile={sharing(host)} />);
      host.capture([CLAUDE]);
      await userEvent.click(
        await screen.findByRole("button", { name: "Claude Code" }),
      );

      await screen.findByText("It can see and use Notes and Pull requests.");
      expect(
        screen.queryByRole("list", { name: "What Claude Code is using" }),
      ).not.toBeInTheDocument();
    });

    it("says when it has full control", async () => {
      const host = new FakeHost();
      render(<Agents clock={clock} domicile={sharing(host)} />);
      host.capture([
        {
          ...CLAUDE,
          body: { ...CLAUDE.body, actions: [], reach: { type: "desk" } },
        },
      ]);
      await userEvent.click(
        await screen.findByRole("button", { name: "Claude Code" }),
      );

      expect(
        await screen.findByText("It has full control."),
      ).toBeInTheDocument();
    });
  });

  describe("several agent sessions", () => {
    const session = (id: number, agent: string, title: string) => ({
      app_id: "",
      body: {
        actions: [{ at_ms: NOW, said: `Read ${title}` }],
        agent,
        reach: {
          type: "windows",
          windows: [{ id: `w${String(id)}`, kind: "browser", title }],
        },
      },
      id,
      kind: "agent",
    });

    it("share one pill, named by the agent and counted", async () => {
      const host = new FakeHost();
      render(<Agents clock={clock} domicile={sharing(host)} />);
      host.capture([
        session(8, "Claude Code", "Notes"),
        session(9, "Claude Code", "Pull requests"),
      ]);

      expect(
        (await screen.findAllByRole("button")).map(
          (button) => button.textContent,
        ),
      ).toEqual(["Claude Code2"]);
      await restOn(
        screen.getByRole("button", { name: "2 Claude Code sessions" }),
      );
      expect(screen.getByRole("tooltip")).toHaveTextContent(
        "2 Claude Code sessions are in control",
      );
    });

    it("name the pill Agents when the agents differ", async () => {
      const host = new FakeHost();
      render(<Agents clock={clock} domicile={sharing(host)} />);
      host.capture([
        session(8, "Claude Code", "Notes"),
        session(9, "Codex", "~/src"),
      ]);

      expect(
        (await screen.findByRole("button", { name: "2 agents" })).textContent,
      ).toBe("Agents2");
    });

    it("list each session, with its own buttons and one to stop all", async () => {
      const host = new FakeHost();
      render(<Agents clock={clock} domicile={sharing(host)} />);
      host.capture([
        session(8, "Claude Code", "Notes"),
        session(9, "Codex", "~/src"),
      ]);
      await userEvent.click(
        await screen.findByRole("button", { name: "2 agents" }),
      );

      expect(
        await screen.findByText("2 agents are in control"),
      ).toBeInTheDocument();
      const codex = screen.getByRole("region", { name: "Codex" });
      expect(
        within(codex).getByText("Can see and use ~/src."),
      ).toBeInTheDocument();
      expect(within(codex).getByText("Read ~/src")).toBeInTheDocument();
      await userEvent.click(
        within(codex).getByRole("button", { name: "Change" }),
      );
      await userEvent.click(
        within(screen.getByRole("region", { name: "Claude Code" })).getByRole(
          "button",
          { name: "Stop" },
        ),
      );
      await userEvent.click(screen.getByRole("button", { name: "Stop all" }));
      expect(host.answers).toEqual([
        [9, { kind: "change" }],
        [8, { kind: "stop" }],
        [8, { kind: "stop" }],
        [9, { kind: "stop" }],
      ]);
    });
  });
});
