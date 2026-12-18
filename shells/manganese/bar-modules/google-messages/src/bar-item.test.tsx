import { describe, expect, it } from "bun:test";
import { BarContext } from "@domicile-desktop/manganese-bar/bar-context";
import { PanelKeyboardContext } from "@domicile-desktop/manganese-bar/panel-keyboard";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import {
  WEBVIEW_FOCUS_REQUEST_EVENT,
  WEBVIEW_LOADING_CHANGE_EVENT,
  WEBVIEW_PERMISSION_REQUEST_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { DomicileProvider } from "@domicile-desktop/sdk-react/domicile-provider";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { css } from "../styled-system/css";

import { GoogleMessages } from "./bar-item";

/** Holds nothing: for tests that do not look at the keyboard. */
const ignoreKeyboard = () => () => undefined;

/** The item on a bar for each of `screens`, on one desktop. */
const onBars = (
  fake: FakeDomicileHost,
  screens: readonly string[],
  hold: () => () => void = ignoreKeyboard,
) => (
  <DomicileProvider domicile={fake.domicile}>
    <PanelKeyboardContext value={hold}>
      {screens.map((name) => (
        <Bar key={name} screen={name}>
          <GoogleMessages />
        </Bar>
      ))}
    </PanelKeyboardContext>
  </DomicileProvider>
);

const Bar = ({ children, screen }: { children: ReactNode; screen: string }) => (
  <div data-screen={screen}>
    <BarContext value={{ locked: false, popsUp: false, screen }}>
      {children}
    </BarContext>
  </div>
);

const page = () => {
  const views = document.querySelectorAll("webview");
  expect(views).toHaveLength(1);
  return views[0] as HTMLElement;
};

/** Finishes loading the page, which then has `unread` unread conversations. */
const loadWith = (unread: number) => {
  act(() => {
    Object.assign(page(), {
      loading: false,
      // The count now, and no change after it.
      nextMatchCount: (_selector: string, count: number) =>
        count === unread
          ? new Promise<number>(() => undefined)
          : Promise.resolve(unread),
    });
    page().dispatchEvent(new Event(WEBVIEW_LOADING_CHANGE_EVENT));
  });
};

describe("GoogleMessages", () => {
  it("loads Messages in the user's storage before it is opened, hidden", () => {
    // The engine denies notifications to a page in a partition.
    render(onBars(new FakeDomicileHost(), ["left"]));

    expect(page()).toHaveAttribute("src", "https://messages.google.com/web/");
    expect(page()).not.toHaveAttribute("partition");
    expect(page()).not.toBeVisible();
  });

  it("counts Messages' unread conversations, read from its page", async () => {
    render(onBars(new FakeDomicileHost(), ["left", "right"]));

    loadWith(2);

    const counted = await screen.findAllByRole("button", {
      name: "Messages: 2 new",
    });
    expect(counted).toHaveLength(2);
    expect(counted[0]).toHaveTextContent("2");
  });

  it("is round, like the bar's other icon buttons, with or without a count", async () => {
    render(onBars(new FakeDomicileHost(), ["left"]));
    const isRound = (button: HTMLElement) => {
      expect(button.className).toContain(css({ inlineSize: 7 }));
      expect(button.className).toContain(css({ padding: 0 }));
    };

    isRound(screen.getByRole("button", { name: "Messages" }));
    loadWith(1);
    isRound(await screen.findByRole("button", { name: "Messages: 1 new" }));
  });

  it("shows the page when pressed", async () => {
    render(onBars(new FakeDomicileHost(), ["left"]));

    await userEvent.click(screen.getByRole("button", { name: "Messages" }));

    expect(page()).toBeVisible();
  });

  it("keeps the keyboard while open", async () => {
    const held = new Promise<void>((resolve) => {
      render(
        onBars(new FakeDomicileHost(), ["left"], () => {
          resolve();
          return () => undefined;
        }),
      );
    });

    await userEvent.click(screen.getByRole("button", { name: "Messages" }));

    await held;
  });

  it("draws one page for every bar, and shows it from any of them", async () => {
    render(onBars(new FakeDomicileHost(), ["left", "right"]));

    const [, right] = screen.getAllByRole("button", { name: "Messages" });
    await userEvent.click(right as HTMLElement);

    expect(page()).toBeVisible();
  });

  it("keeps a page when the bar that drew it goes", () => {
    const fake = new FakeDomicileHost();
    const { rerender } = render(onBars(fake, ["left", "right"]));

    rerender(onBars(fake, ["right"]));

    expect(page()).toBeInTheDocument();
  });

  it("shows the page when it asks to be shown, as on a press of its notification", async () => {
    render(onBars(new FakeDomicileHost(), ["left"]));

    act(() => {
      page().dispatchEvent(new Event(WEBVIEW_FOCUS_REQUEST_EVENT));
    });

    await waitFor(() => {
      expect(page()).toBeVisible();
    });
  });

  it("reloads the page when the network comes back, as it may have loaded offline", () => {
    render(onBars(new FakeDomicileHost(), ["left"]));
    let reloads = 0;
    Object.assign(page(), {
      reload: () => {
        reloads += 1;
      },
    });

    act(() => {
      globalThis.dispatchEvent(new Event("online"));
    });

    expect(reloads).toBe(1);
  });

  it("asks the page's permission requests above it", async () => {
    render(onBars(new FakeDomicileHost(), ["left"]));
    await userEvent.click(screen.getByRole("button", { name: "Messages" }));

    fireEvent(
      page(),
      Object.assign(
        new Event(WEBVIEW_PERMISSION_REQUEST_EVENT, { cancelable: true }),
        {
          allow: () => undefined,
          deny: () => undefined,
          dismiss: () => undefined,
          origin: "https://messages.google.com",
          permissions: ["notifications"],
        },
      ),
    );

    expect(await screen.findByText("messages.google.com")).toBeVisible();
    expect(screen.getByText("Notifications")).toBeVisible();
  });
});
