import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setSystemTime,
} from "bun:test";
import type { WebViewPromptKind } from "@domicile-desktop/sdk/webview-element";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PromptAsk } from "./PromptAsk";
import type { PromptRequest } from "./usePromptRequest";

/** A request of `kind`, recording its answers. */
const requestFor = (
  answers: string[],
  kind: WebViewPromptKind,
  {
    details = [] as readonly string[],
    origin = "https://vscode.dev",
    pin = "",
    subject = "",
  } = {},
): PromptRequest => ({
  accept: (choice = 0, text = "") => {
    answers.push(`accept ${choice} ${text}`);
  },
  details,
  dismiss: () => {
    answers.push("dismiss");
  },
  kind,
  origin,
  pin,
  subject,
});

/** When a question is asked, on a clock that stands still. */
const ASKED_AT = Date.UTC(2026, 0, 1);
beforeEach(() => {
  setSystemTime(ASKED_AT);
});
afterEach(() => {
  setSystemTime();
});

/** Asks, and gives the user long enough to have read it. */
const ask = (request: PromptRequest) => {
  render(<PromptAsk request={request} />);
  setSystemTime(ASKED_AT + 500);
};

/** Asks with the keyboard, as in the window the user is in. */
const askFocused = (request: PromptRequest) => {
  render(
    <PromptAsk
      ref={(element) => {
        element?.focus();
      }}
      request={request}
    />,
  );
  setSystemTime(ASKED_AT + 500);
};

describe("PromptAsk", () => {
  // A page can have its user double-click where the button will be.
  it("takes no yes until it could be read, and no at once", async () => {
    const answers: string[] = [];
    ask(requestFor(answers, "extension-permissions"));
    const allow = screen.getByRole("button", { name: "Allow" });

    setSystemTime(ASKED_AT + 499);
    await userEvent.click(allow);
    expect(answers).toStrictEqual([]);

    setSystemTime(ASKED_AT + 500);
    await userEvent.click(allow);
    expect(answers).toStrictEqual(["accept 0 "]);

    setSystemTime(ASKED_AT);
    await userEvent.click(screen.getByRole("button", { name: "Don't allow" }));
    expect(answers).toStrictEqual(["accept 0 ", "dismiss"]);
  });

  describe("the keyboard", () => {
    // The user may be typing in the page as it asks.
    it("answers nothing until a button is picked", async () => {
      const answers: string[] = [];
      askFocused(requestFor(answers, "file-edit", { subject: "notes.md" }));
      expect(screen.getByRole("alertdialog")).toHaveFocus();

      await userEvent.keyboard(" {Enter}");
      expect(answers).toStrictEqual([]);

      await userEvent.tab();
      expect(screen.getByRole("button", { name: "Don't allow" })).toHaveFocus();
      await userEvent.tab();
      await userEvent.keyboard("{Enter}");
      expect(answers).toStrictEqual(["accept 0 "]);
    });

    it("refuses with Escape", async () => {
      const answers: string[] = [];
      askFocused(requestFor(answers, "bluetooth-confirm"));

      await userEvent.keyboard("{Escape}");

      expect(answers).toStrictEqual(["dismiss"]);
    });

    it("starts in the field for a PIN", () => {
      askFocused(requestFor([], "bluetooth-pin"));

      expect(screen.getByLabelText("PIN")).toHaveFocus();
    });
  });

  describe("file access", () => {
    it("asks to let the site edit the file, showing its path", () => {
      ask(
        requestFor([], "file-edit", {
          details: ["/home/ada/notes.md"],
          subject: "notes.md",
        }),
      );

      const dialog = screen.getByRole("alertdialog", {
        name: "Let vscode.dev edit notes.md?",
      });
      expect(within(dialog).getByText("/home/ada/notes.md")).toBeTruthy();
    });

    it("allows it", async () => {
      const answers: string[] = [];
      ask(requestFor(answers, "file-view", { subject: "Photos" }));

      await userEvent.click(screen.getByRole("button", { name: "Allow" }));

      expect(answers).toStrictEqual(["accept 0 "]);
    });

    it("refuses it", async () => {
      const answers: string[] = [];
      ask(requestFor(answers, "file-view", { subject: "Photos" }));

      await userEvent.click(
        screen.getByRole("button", { name: "Don't allow" }),
      );

      expect(answers).toStrictEqual(["dismiss"]);
    });
  });

  describe("a client certificate", () => {
    it("lists the certificates and signs in with the picked one", async () => {
      const answers: string[] = [];
      ask(
        requestFor(answers, "client-certificate", {
          details: ["Ada\nExample CA", "Ada (work)\nWork CA"],
          origin: "https://intranet.example",
        }),
      );

      const dialog = screen.getByRole("alertdialog", {
        name: "Choose a certificate",
      });
      expect(dialog).toHaveAccessibleDescription(
        "intranet.example asks for a certificate to sign you in.",
      );
      await userEvent.click(within(dialog).getByText("Ada (work)"));
      await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

      expect(answers).toStrictEqual(["accept 1 "]);
    });

    it("continues without one", async () => {
      const answers: string[] = [];
      ask(
        requestFor(answers, "client-certificate", {
          details: ["Ada\nExample CA"],
        }),
      );

      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(answers).toStrictEqual(["dismiss"]);
    });
  });

  describe("Bluetooth pairing", () => {
    it("sends the typed PIN", async () => {
      const answers: string[] = [];
      ask(requestFor(answers, "bluetooth-pin", { subject: "Keyboard K380" }));

      await userEvent.type(screen.getByLabelText("PIN"), "0000{Enter}");

      expect(answers).toStrictEqual(["accept 0 0000"]);
    });

    it("asks to check the PIN the device shows", () => {
      ask(
        requestFor([], "bluetooth-confirm", {
          pin: "123456",
          subject: "Keyboard K380",
        }),
      );

      expect(
        screen.getByRole("alertdialog", { name: "Pair with Keyboard K380?" }),
      ).toHaveAccessibleDescription("Check that Keyboard K380 shows 123456.");
    });
  });

  describe("an extension", () => {
    it("lists the permissions it asks for", async () => {
      const answers: string[] = [];
      ask(
        requestFor(answers, "extension-permissions", {
          details: ["Read your browsing history"],
          origin: "chrome-extension://abcdefghijklmnop",
          subject: "Dark Reader",
        }),
      );

      const dialog = screen.getByRole("alertdialog", {
        name: "Dark Reader wants more permissions",
      });
      expect(
        within(dialog).getByText("Read your browsing history"),
      ).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Allow" }));

      expect(answers).toStrictEqual(["accept 0 "]);
    });

    it("says when an extension to add needs no permissions", () => {
      ask(requestFor([], "extension-install", { subject: "Dark Reader" }));

      expect(
        screen.getByRole("alertdialog", { name: "Add Dark Reader?" }),
      ).toHaveAccessibleDescription("It needs no special permissions.");
    });
  });

  describe("a form sent again", () => {
    it("resends it", async () => {
      const answers: string[] = [];
      ask(requestFor(answers, "resend-form", { subject: "Checkout" }));

      screen.getByRole("alertdialog", { name: "Send the form again?" });
      await userEvent.click(screen.getByRole("button", { name: "Send again" }));

      expect(answers).toStrictEqual(["accept 0 "]);
    });
  });

  describe("a page that stopped responding", () => {
    it("names the page and waits for it", async () => {
      const answers: string[] = [];
      ask(requestFor(answers, "unresponsive", { subject: "Inbox" }));

      expect(
        screen.getByRole("alertdialog", {
          name: "This page isn't responding",
        }),
      ).toHaveAccessibleDescription(
        "Inbox isn't responding. You can wait for it, or close it and reload later.",
      );
      await userEvent.click(screen.getByRole("button", { name: "Wait" }));

      expect(answers).toStrictEqual(["dismiss"]);
    });

    it("closes it", async () => {
      const answers: string[] = [];
      ask(requestFor(answers, "unresponsive"));

      await userEvent.click(screen.getByRole("button", { name: "Close page" }));

      expect(answers).toStrictEqual(["accept 0 "]);
    });
  });

  it("offers another folder for one the browser won't open", async () => {
    const answers: string[] = [];
    ask(
      requestFor(answers, "file-restricted", {
        details: ["/etc"],
        subject: "etc",
      }),
    );

    expect(
      screen.getByRole("alertdialog", { name: "Pick a different folder" }),
    ).toHaveTextContent("It holds system files, so vscode.dev can't open it.");
    await userEvent.click(screen.getByRole("button", { name: "Pick another" }));

    expect(answers).toStrictEqual(["accept 0 "]);
  });

  it("warns before saving a file that can do harm", async () => {
    const answers: string[] = [];
    ask(requestFor(answers, "file-dangerous", { subject: "setup.sh" }));

    expect(
      screen.getByRole("alertdialog", { name: "Save setup.sh anyway?" }),
    ).toHaveTextContent("This kind of file can harm your computer.");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(answers).toStrictEqual(["dismiss"]);
  });

  it("warns before saving a file that came unencrypted", async () => {
    const answers: string[] = [];
    ask(requestFor(answers, "file-insecure", { subject: "manual.pdf" }));

    expect(
      screen.getByRole("alertdialog", { name: "Save manual.pdf anyway?" }),
    ).toHaveTextContent("someone could have changed it on the way.");
    await userEvent.click(screen.getByRole("button", { name: "Save anyway" }));

    expect(answers).toStrictEqual(["accept 0 "]);
  });

  it("lists what an extension turned off for wanting more would get", async () => {
    const answers: string[] = [];
    ask(
      requestFor(answers, "extension-re-enable", {
        details: ["Read your browsing history"],
        subject: "Dark Reader",
      }),
    );

    expect(
      within(
        screen.getByRole("alertdialog", { name: "Turn Dark Reader back on?" }),
      ).getByText("Read your browsing history"),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Turn on" }));

    expect(answers).toStrictEqual(["accept 0 "]);
  });
});
