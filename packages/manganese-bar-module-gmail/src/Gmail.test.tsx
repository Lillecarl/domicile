import { describe, expect, it } from "bun:test";
import { sharedWatch } from "@domicile-desktop/sdk-react/shared-watch";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { css } from "../styled-system/css";
import { Gmail } from "./Gmail";
import type { Inbox as InboxReading } from "./inbox";
import { Inbox } from "./inbox";

const EMAIL = "me@example.com";

/** A test-controlled inbox: `report` sends what the watch would. */
const heldInbox = () => {
  const listeners: ((inbox: InboxReading) => void)[] = [];
  return {
    inbox: sharedWatch((onInbox: (inbox: InboxReading) => void) => {
      listeners.push(onInbox);
      return () => undefined;
    }),
    report: (inbox: InboxReading) => {
      act(() => {
        for (const onInbox of listeners) {
          onInbox(inbox);
        }
      });
    },
  };
};

const ignoreOpen = () => undefined;

const ignoreSignIn = () => undefined;

/** The item for `inbox`, opening nothing. */
const shown = (reading: InboxReading) => {
  const held = heldInbox();
  const rendered = render(
    <Gmail
      email={EMAIL}
      inbox={held.inbox}
      nickname="Work"
      onOpen={ignoreOpen}
      onSignIn={ignoreSignIn}
    />,
  );
  held.report(reading);
  return rendered;
};

/** Clicks the button named `name` in an item for `inbox`; resolves with what it opened. */
const opened = (reading: InboxReading, name: string) =>
  new Promise<string>((resolve) => {
    const held = heldInbox();
    render(
      <Gmail
        email={EMAIL}
        inbox={held.inbox}
        nickname="Work"
        onOpen={resolve}
        onSignIn={ignoreSignIn}
      />,
    );
    held.report(reading);
    fireEvent.click(screen.getByRole("button", { name }));
  });

describe("Gmail", () => {
  it("shows nothing before the first reading", () => {
    const { container } = render(
      <Gmail
        email={EMAIL}
        inbox={heldInbox().inbox}
        nickname="Work"
        onOpen={ignoreOpen}
        onSignIn={ignoreSignIn}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  describe("signed out", () => {
    it("offers to sign in", () => {
      shown(Inbox.SignedOut());

      expect(
        screen.getByRole("button", { name: "Sign in to me@example.com" }),
      ).toBeVisible();
    });

    it("signs the account in", async () => {
      await new Promise<void>((resolve) => {
        const held = heldInbox();
        render(
          <Gmail
            email={EMAIL}
            inbox={held.inbox}
            nickname="Work"
            onOpen={ignoreOpen}
            onSignIn={resolve}
          />,
        );
        held.report(Inbox.SignedOut());
        fireEvent.click(
          screen.getByRole("button", { name: "Sign in to me@example.com" }),
        );
      });
    });
  });

  describe("counted", () => {
    it("shows nothing for an empty inbox", () => {
      const { container } = shown(Inbox.Counted(0, 0));

      expect(container).toBeEmptyDOMElement();
    });

    it("shows the total, plainly, with nothing unread", () => {
      shown(Inbox.Counted(12, 0));

      const button = screen.getByRole("button", {
        name: "Work: 12 conversations",
      });
      expect(button).toHaveTextContent("Work12");
      expect(button).toHaveAttribute("data-unread", "false");
    });

    it("shows the total with an unread badge, lit, with something unread", () => {
      shown(Inbox.Counted(12, 3));

      const button = screen.getByRole("button", {
        name: "Work: 3 unread of 12 conversations",
      });
      expect(button).toHaveTextContent("Work123");
      expect(button).toHaveAttribute("data-unread", "true");
    });

    it("keeps its text clear of the rounded ends", () => {
      // Half the 28px height: the ends' radius.
      shown(Inbox.Counted(12, 0));

      expect(
        screen.getByRole("button", { name: "Work: 12 conversations" })
          .className,
      ).toContain(css({ paddingInline: 3 }));
    });

    it("opens the account's inbox", async () => {
      expect(
        await opened(
          Inbox.Counted(12, 3),
          "Work: 3 unread of 12 conversations",
        ),
      ).toBe("https://mail.google.com/mail/?authuser=me%40example.com");
    });
  });

  describe("failed", () => {
    it("warns, naming why", async () => {
      shown(Inbox.Failed("Gmail's page answered 500"));

      const button = screen.getByRole("button", {
        name: "Work: could not read the inbox",
      });
      await userEvent.hover(button);
      expect(
        await screen.findByRole("tooltip", {}, { timeout: 2000 }),
      ).toHaveTextContent(
        "Work: could not read the inbox: Gmail's page answered 500",
      );
    });

    it("opens the account's inbox", async () => {
      expect(
        await opened(
          Inbox.Failed("Gmail's page answered 500"),
          "Work: could not read the inbox",
        ),
      ).toBe("https://mail.google.com/mail/?authuser=me%40example.com");
    });
  });
});
