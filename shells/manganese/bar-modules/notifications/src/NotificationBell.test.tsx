import { describe, expect, it } from "bun:test";
import { screenOfBell } from "@domicile-desktop/manganese-notifications/notifications-context";
import {
  createHandle,
  Popover,
} from "@domicile-desktop/sdk-component-library/Popover";
import { restOn } from "@domicile-desktop/test-support/rest-on";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NotificationBell } from "./NotificationBell";

/** A bell on `left` with `unread`, and the drawer it opens. */
const bell = (unread: number, opened: string[] = [], paused = false) => {
  const handle = createHandle();
  return render(
    <>
      <NotificationBell
        handle={handle}
        paused={paused}
        screen="left"
        unread={unread}
      />
      <Popover
        handle={handle}
        onOpenChange={(open, { trigger }) => {
          if (open) {
            opened.push(screenOfBell(trigger));
          }
        }}
      >
        Drawer
      </Popover>
    </>,
  );
};

describe("NotificationBell", () => {
  it("is the notifications, and opens them under itself", async () => {
    const opened: string[] = [];
    bell(0, opened);

    await userEvent.click(
      screen.getByRole("button", { name: "Notifications" }),
    );

    expect(await screen.findByText("Drawer")).toBeVisible();
    expect(opened).toEqual(["left"]);
  });

  it("says how many arrived since they were last opened", async () => {
    bell(3);

    expect(
      screen.getByRole("button", { name: "Notifications, 3 unread" }),
    ).toHaveTextContent("3");
    await restOn(
      screen.getByRole("button", { name: "Notifications, 3 unread" }),
    );
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "Notifications, 3 unread",
    );
  });

  it("says while notifications are paused", () => {
    bell(3, [], true);

    expect(
      screen.getByRole("button", {
        name: "Notifications, 3 unread, paused",
      }),
    ).toBeInTheDocument();
  });

  it("strikes the bell through while notifications are paused", () => {
    const { container } = bell(3, [], true);

    expect(container.querySelector("svg")).toHaveAttribute("data-slashed");
  });

  it("stops counting where a badge has room", () => {
    bell(42);

    expect(
      screen.getByRole("button", { name: "Notifications, 42 unread" }),
    ).toHaveTextContent("9+");
  });

  it("swings when a notification arrives, not when they are read", () => {
    const handle = createHandle();
    const { container, rerender } = render(
      <NotificationBell
        handle={handle}
        paused={false}
        screen="left"
        unread={1}
      />,
    );
    rerender(
      <NotificationBell
        handle={handle}
        paused={false}
        screen="left"
        unread={2}
      />,
    );
    expect(
      container.querySelector("[data-part=clapper] [data-cued]"),
    ).not.toBeNull();

    const read = render(
      <NotificationBell
        handle={handle}
        paused={false}
        screen="right"
        unread={2}
      />,
    );
    read.rerender(
      <NotificationBell
        handle={handle}
        paused={false}
        screen="right"
        unread={0}
      />,
    );
    expect(read.container.querySelector("[data-cued]")).toBeNull();
  });
});
