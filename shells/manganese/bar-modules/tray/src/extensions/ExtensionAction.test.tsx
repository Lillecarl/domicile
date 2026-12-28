import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import { appMenu } from "@domicile-desktop/sdk/app-menu";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type {
  Extension,
  ExtensionPopup,
} from "@domicile-desktop/sdk/extension";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import {
  WEBVIEW_CLOSE_EVENT,
  WEBVIEW_CONTENT_SIZE_CHANGE_EVENT,
  WEBVIEW_CONTEXT_MENU_EVENT,
  WEBVIEW_DEVICE_REQUEST_EVENT,
  WEBVIEW_DIALOG_EVENT,
  WEBVIEW_DIALOG_WITHDRAWN_EVENT,
  WEBVIEW_FILE_CHOOSER_EVENT,
  WEBVIEW_LOADING_CHANGE_EVENT,
  WEBVIEW_PERMISSION_REQUEST_EVENT,
  WEBVIEW_PICKER_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { patchElements } from "@domicile-desktop/test-support/patch-elements";
import { drawAt } from "@domicile-desktop/test-support/popup-layout";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ExtensionAction } from "./ExtensionAction";

const BLOCKER = "abcdefghijklmnopabcdefghijklmnop";
const COUNTER = "ponmlkjihgfedcbaponmlkjihgfedcba";
const POPUP = `chrome-extension://${BLOCKER}/popup.html`;
/** Blocker's popup, open. */
const OPEN: ExtensionPopup = { id: BLOCKER, popup: POPUP, profile: "default" };

/** An extension whose click opens its popup. */
const blocker: Extension = {
  badgeColor: "#00000000",
  badgeText: "",
  enabled: true,
  icon: "data:image/png;base64,iVBORw0KGgo=",
  id: BLOCKER,
  name: "Blocker",
  popup: POPUP,
  profile: "default",
  title: "Blocker: on for this site",
};

/** An extension whose click fires `action.onClicked`, with a badge set. */
const counter: Extension = {
  badgeColor: "#d93025ff",
  badgeText: "12",
  enabled: true,
  icon: "data:image/png;base64,iVBORw0KGgo=",
  id: COUNTER,
  name: "Counter",
  popup: undefined,
  profile: "default",
  title: "Counter",
};

/** A host that records every extension the tray activated, in order. */
const recordingDomicile = (activated: string[]): Domicile =>
  ({
    extensions: {
      activate: (id: string) => {
        activated.push(id);
      },
    },
  }) as unknown as Domicile;

const NO_DOMICILE = recordingDomicile([]);

// Undoes the view state a test gave every element.
const unpatches: (() => void)[] = [];
afterEach(() => {
  for (const unpatch of unpatches.splice(0).reverse()) {
    unpatch();
  }
});

/**
 * The popup's view, portaled to the body, once base-ui has positioned it (a
 * tick after mount).
 */
const popupView = (): Promise<HTMLWebViewElement> =>
  waitFor(() => {
    const view = document.querySelector("webview");
    if (view === null) {
      throw new Error("test: the popup rendered no view");
    } else {
      return view;
    }
  });

/** The action with `opened` open; resolves with the next `opened` requested. */
const trayAsking = (
  extension: Extension,
  opened: ExtensionPopup | undefined,
): Promise<ExtensionPopup | undefined> =>
  new Promise((resolve) => {
    render(
      <ExtensionAction
        domicile={NO_DOMICILE}
        extension={extension}
        onActivate={() => undefined}
        onOpen={resolve}
        opened={opened}
      />,
    );
  });

/**
 * A fake engine camera request from the popup, recording its answers. Built
 * by hand because the test DOM lacks the engine's event type.
 */
const askCamera = (view: HTMLWebViewElement, answers: string[]) => {
  fireEvent(
    view,
    Object.assign(
      new Event(WEBVIEW_PERMISSION_REQUEST_EVENT, { cancelable: true }),
      {
        allow: () => {
          answers.push("allow");
        },
        deny: () => {
          answers.push("deny");
        },
        dismiss: () => {
          answers.push("dismiss");
        },
        origin: `chrome-extension://${BLOCKER}`,
        permissions: ["camera"],
      },
    ),
  );
};

/** Blocker's popup asks for a file to import, recording the answers. */
const askFile = (view: HTMLWebViewElement, answers: string[]) => {
  fireEvent(
    view,
    Object.assign(new Event(WEBVIEW_FILE_CHOOSER_EVENT, { cancelable: true }), {
      accept: [],
      cancel: () => {
        answers.push("cancel");
      },
      choose: (paths: readonly string[]) => {
        answers.push(`choose ${paths.join(",")}`);
      },
      currentFolder: "",
      home: "/home/someone",
      mode: "open",
      suggestedName: "",
    }),
  );
};

/** Counter's action menu: one item. */
const COUNTER_MENU = [
  {
    checked: false,
    enabled: true,
    id: 7,
    label: "Reset count",
    type: "normal",
    visible: true,
  },
];

/**
 * A host whose Counter has action menu `menu`, written as the engine writes
 * it, recording the items run.
 */
const menuDomicile = (ran: number[], menu: unknown = COUNTER_MENU): Domicile =>
  ({
    extensions: {
      activate: () => undefined,
      menu: (id: string) =>
        Promise.resolve(id === COUNTER ? appMenu(JSON.stringify(menu)) : []),
      runMenuItem: (item: number) => {
        ran.push(item);
      },
    },
  }) as unknown as Domicile;

/**
 * Starts every view as the engine's starts: nothing loading, no size. On the
 * prototype, because the view reads them as it mounts.
 */
const startUnloaded = () => {
  unpatches.push(
    patchElements("contentHeight", () => ({ value: 0 })),
    patchElements("contentWidth", () => ({ value: 0 })),
    patchElements("loading", () => ({ value: false })),
  );
};

/** Tells `view`'s popup its page has loaded and sized itself. */
const finishLoading = (view: HTMLWebViewElement) => {
  Object.defineProperties(view, {
    contentHeight: { configurable: true, value: 170 },
    contentWidth: { configurable: true, value: 230 },
    loading: { configurable: true, value: false },
  });
  fireEvent(view, new Event(WEBVIEW_LOADING_CHANGE_EVENT));
};

/** Blocker's popup, still loading, with focus on its panel. */
const renderLoading = async (
  domicile: Domicile = new FakeDesktop().domicile,
  onOpen: (popup: ExtensionPopup | undefined) => void = () => undefined,
) => {
  startUnloaded();
  render(
    <>
      <input aria-label="Elsewhere" />
      <ExtensionAction
        domicile={domicile}
        extension={blocker}
        onActivate={() => undefined}
        onOpen={onOpen}
        opened={OPEN}
      />
    </>,
  );
  const view = await popupView();
  // The test DOM knows no `<webview>`, which the engine makes focusable.
  view.tabIndex = 0;
  await waitFor(() => {
    expect(screen.getByRole("dialog")).toHaveFocus();
  });
  return view;
};

describe("ExtensionAction", () => {
  describe("its menu", () => {
    it("opens the extension's items on a right click, and runs one", async () => {
      const ran: number[] = [];
      render(
        <ExtensionAction
          domicile={menuDomicile(ran)}
          extension={counter}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={undefined}
        />,
      );

      fireEvent.contextMenu(screen.getByRole("button", { name: "Counter" }));
      await userEvent.click(
        await screen.findByRole("menuitem", { name: "Reset count" }),
      );

      expect(ran).toStrictEqual([7]);
    });

    it("shows the items of the one entry an extension nests them under", async () => {
      render(
        <ExtensionAction
          domicile={menuDomicile(
            [],
            [
              {
                checked: false,
                enabled: true,
                id: 1,
                label: "Counter",
                submenu: COUNTER_MENU,
                type: "submenu",
                visible: true,
              },
            ],
          )}
          extension={counter}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={undefined}
        />,
      );

      fireEvent.contextMenu(screen.getByRole("button", { name: "Counter" }));

      expect(
        await screen.findByRole("menuitem", { name: "Reset count" }),
      ).toBeVisible();
      expect(
        screen.queryByRole("menuitem", { name: "Counter" }),
      ).not.toBeInTheDocument();
    });

    it("opens nothing for an extension with no items", async () => {
      render(
        <ExtensionAction
          domicile={menuDomicile([])}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={undefined}
        />,
      );

      fireEvent.contextMenu(
        screen.getByRole("button", { name: "Blocker: on for this site" }),
      );
      await Promise.resolve();

      expect(screen.queryByRole("menu")).toBeNull();
    });
  });

  describe("rendering", () => {
    it("draws a badge in its color, and none without text", () => {
      render(
        <>
          <ExtensionAction
            domicile={NO_DOMICILE}
            extension={blocker}
            onActivate={() => undefined}
            onOpen={() => undefined}
            opened={undefined}
          />
          <ExtensionAction
            domicile={NO_DOMICILE}
            extension={counter}
            onActivate={() => undefined}
            onOpen={() => undefined}
            opened={undefined}
          />
        </>,
      );

      expect(screen.getByText("12").style.backgroundColor).toBe("#d93025ff");
      expect(
        screen.getByRole("button", { name: "Blocker: on for this site" })
          .textContent,
      ).toBe("");
    });

    it("holds the popup in a view while it is open, and nothing while not", async () => {
      const { rerender } = render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={undefined}
        />,
      );

      expect(document.querySelector("webview")).toBeNull();

      rerender(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={OPEN}
        />,
      );

      expect((await popupView()).getAttribute("src")).toBe(POPUP);
    });

    it("opens the popup in the extension's own browser profile", async () => {
      render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={{ ...blocker, profile: "work" }}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={{ ...OPEN, profile: "work" }}
        />,
      );

      expect((await popupView()).getAttribute("profile")).toBe("work");
    });

    it("marks the popup's view an extension popup, so its page is no tab", async () => {
      render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={OPEN}
        />,
      );

      expect((await popupView()).hasAttribute("extensionpopup")).toBe(true);
    });

    it("draws the popup's panel flush, with no padding framing the page", async () => {
      render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={OPEN}
        />,
      );

      await popupView();

      expect(screen.getByRole("dialog")).toHaveAttribute("data-flush");
    });

    it("has room for Chrome's 600 pixels on a small laptop's screen", async () => {
      const action = (opened: ExtensionPopup | undefined) => (
        <div data-screen="DP-1" data-testid="screen">
          <ExtensionAction
            domicile={NO_DOMICILE}
            extension={blocker}
            onActivate={() => undefined}
            onOpen={() => undefined}
            opened={opened}
          />
        </div>
      );
      const { rerender } = render(action(undefined));
      drawAt(screen.getByTestId("screen"), {
        height: 768,
        width: 1366,
        x: 0,
        y: 0,
      });

      rerender(action(OPEN));
      await popupView();

      expect(
        screen
          .getByRole("dialog")
          .parentElement?.style.getPropertyValue("--screen-cap"),
      ).toBe("691px");
    });

    it("sizes the popup's view to its content once the page says what that is", async () => {
      render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={OPEN}
        />,
      );
      const view = await popupView();
      const before = [view.style.inlineSize, view.style.blockSize];

      // The engine's reply, held by the element and announced by the event.
      Object.defineProperties(view, {
        contentHeight: { configurable: true, value: 170 },
        contentWidth: { configurable: true, value: 230 },
      });
      fireEvent(view, new Event(WEBVIEW_CONTENT_SIZE_CHANGE_EVENT));

      expect(before).toStrictEqual(["", ""]);
      await waitFor(() => {
        expect([view.style.inlineSize, view.style.blockSize]).toStrictEqual([
          "230px",
          "170px",
        ]);
      });
    });
    it("shows the popup only once its page has loaded and sized itself, as Chrome does", async () => {
      startUnloaded();
      render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={OPEN}
        />,
      );
      const view = await popupView();
      const panel = screen.getByRole("dialog");
      const withheld = () => panel.hasAttribute("data-withheld");
      const before = withheld();

      // The page starts loading, then sizes itself while it loads.
      Object.defineProperty(view, "loading", {
        configurable: true,
        value: true,
      });
      fireEvent(view, new Event(WEBVIEW_LOADING_CHANGE_EVENT));
      Object.defineProperties(view, {
        contentHeight: { configurable: true, value: 170 },
        contentWidth: { configurable: true, value: 230 },
      });
      fireEvent(view, new Event(WEBVIEW_CONTENT_SIZE_CHANGE_EVENT));
      await waitFor(() => {
        expect(view.style.inlineSize).toBe("230px");
      });
      const whileLoading = withheld();

      Object.defineProperty(view, "loading", {
        configurable: true,
        value: false,
      });
      fireEvent(view, new Event(WEBVIEW_LOADING_CHANGE_EVENT));

      expect([before, whileLoading]).toStrictEqual([true, true]);
      await waitFor(() => {
        expect(withheld()).toBe(false);
      });
    });
  });

  describe("the keyboard", () => {
    it("goes to the popup's page once it shows, as in Chrome", async () => {
      const view = await renderLoading();

      finishLoading(view);

      await waitFor(() => {
        expect(view).toHaveFocus();
      });
    });

    it("stays with what took it while the popup loaded", async () => {
      const view = await renderLoading();
      const elsewhere = screen.getByRole("textbox", {
        hidden: true,
        name: "Elsewhere",
      });
      elsewhere.focus();

      finishLoading(view);

      expect(elsewhere).toHaveFocus();
    });

    it("closes the popup on Escape, which its page would keep", async () => {
      const fake = new FakeDesktop();
      const asked: (ExtensionPopup | undefined)[] = [];
      const view = await renderLoading(fake.domicile, (popup) => {
        asked.push(popup);
      });
      finishLoading(view);
      await waitFor(() => {
        expect(view).toHaveFocus();
      });

      fake.press("Escape");

      expect(asked).toStrictEqual([undefined]);
    });

    it("gives Escape back as focus goes to something over the page, which the engine says no blur for", async () => {
      const fake = new FakeDesktop();
      const view = await renderLoading(fake.domicile);
      finishLoading(view);
      await waitFor(() => {
        expect(view).toHaveFocus();
      });

      fireEvent.focusIn(screen.getByRole("dialog"));

      expect(fake.calls).toContainEqual(["keyboard.ungrab", "Escape"]);
    });

    it("gives Escape back as the page loses the keyboard", async () => {
      const fake = new FakeDesktop();
      const view = await renderLoading(fake.domicile);
      finishLoading(view);
      await waitFor(() => {
        expect(view).toHaveFocus();
      });

      view.blur();

      expect(
        fake.calls.filter(([call]) => call.startsWith("keyboard.")),
      ).toStrictEqual([
        ["keyboard.grab", "Escape"],
        ["keyboard.ungrab", "Escape"],
      ]);
    });
  });

  describe("a click", () => {
    it("opens the popup of an extension that has one", async () => {
      const asked = trayAsking(blocker, undefined);

      await userEvent.click(
        screen.getByRole("button", { name: "Blocker: on for this site" }),
      );

      expect(await asked).toStrictEqual(OPEN);
    });

    it("activates an extension as it opens its popup, and not as it closes it", async () => {
      // Activation mimics Chrome's toolbar click: it grants `activeTab` on the
      // focused browser window, which the popup's `scripting.executeScript`
      // needs. The engine sends no `action.onClicked` when there is a popup.
      const activated: string[] = [];
      const { rerender } = render(
        <ExtensionAction
          domicile={recordingDomicile(activated)}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={undefined}
        />,
      );

      await userEvent.click(
        screen.getByRole("button", { name: "Blocker: on for this site" }),
      );
      rerender(
        <ExtensionAction
          domicile={recordingDomicile(activated)}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={OPEN}
        />,
      );
      await popupView();
      await userEvent.keyboard("{Escape}");

      expect(activated).toStrictEqual([BLOCKER]);
    });

    it("activates an extension that has none, and opens nothing", async () => {
      const activated: string[] = [];
      const opened: (ExtensionPopup | undefined)[] = [];
      render(
        <ExtensionAction
          domicile={recordingDomicile(activated)}
          extension={counter}
          onActivate={() => undefined}
          onOpen={(id) => {
            opened.push(id);
          }}
          opened={undefined}
        />,
      );

      await userEvent.click(screen.getByRole("button", { name: "Counter" }));

      expect(activated).toStrictEqual([COUNTER]);
      expect(opened).toStrictEqual([]);
    });

    it("tells its bar it was clicked, so a popup it then asks for opens there", async () => {
      let clicks = 0;
      render(
        <ExtensionAction
          domicile={recordingDomicile([])}
          extension={counter}
          onActivate={() => {
            clicks += 1;
          }}
          onOpen={() => undefined}
          opened={undefined}
        />,
      );

      await userEvent.click(screen.getByRole("button", { name: "Counter" }));

      expect(clicks).toBe(1);
    });
  });

  describe("a popup its extension asked for", () => {
    it("is drawn, though the action names none", async () => {
      // Phantom clears its action's popup, so a click reaches
      // `action.onClicked`, and opens the popup with `action.openPopup()`.
      const popup = `chrome-extension://${COUNTER}/popup.html`;
      render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={counter}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={{ id: COUNTER, popup, profile: "default" }}
        />,
      );

      expect((await popupView()).getAttribute("src")).toBe(popup);
    });
  });

  describe("closing the popup", () => {
    it("closes when the popup closes itself", async () => {
      const asked = trayAsking(blocker, OPEN);

      fireEvent(
        await popupView(),
        new Event(WEBVIEW_CLOSE_EVENT, { bubbles: true }),
      );

      expect(await asked).toBeUndefined();
    });

    it("closes on Escape", async () => {
      const asked = trayAsking(blocker, OPEN);

      await userEvent.keyboard("{Escape}");

      expect(await asked).toBeUndefined();
    });

    it("closes on a press outside it", async () => {
      const asked = trayAsking(blocker, OPEN);

      await userEvent.click(document.body);

      expect(await asked).toBeUndefined();
    });

    it("closes when a click lands in a page outside it", async () => {
      const page = document.createElement("webview");
      document.body.append(page);
      const asked = trayAsking(blocker, OPEN);
      await popupView();

      fireEvent.focusIn(page);

      expect(await asked).toBeUndefined();
      page.remove();
    });

    it("stays open when a click lands in its own popup", async () => {
      let asked: ExtensionPopup | undefined | null = null;
      render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={(id) => {
            asked = id;
          }}
          opened={OPEN}
        />,
      );

      fireEvent.focusIn(await popupView());

      expect(asked).toBeNull();
    });
  });

  describe("a permission request from the popup", () => {
    it("asks in the panel, naming the extension", async () => {
      render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={OPEN}
        />,
      );

      askCamera(await popupView(), []);

      expect(await screen.findByText("Blocker")).toBeInTheDocument();
      expect(screen.getByText("Camera")).toBeInTheDocument();
    });

    it("answers it, and stops asking", async () => {
      const answers: string[] = [];
      render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={OPEN}
        />,
      );
      askCamera(await popupView(), answers);

      const allow = await screen.findByRole("button", { name: "Allow" });
      // Once it could be read; see `useUnread`.
      setSystemTime(Date.now() + 500);
      await userEvent.click(allow);
      setSystemTime();

      expect(answers).toStrictEqual(["allow"]);
      expect(screen.queryByRole("region", { name: "Request" })).toBeNull();
    });
  });

  // A wallet's popup asks for its hardware wallet.
  describe("a device request from the popup", () => {
    it("connects the device picked above it", async () => {
      const answers: string[] = [];
      render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={OPEN}
        />,
      );
      fireEvent(
        await popupView(),
        Object.assign(
          new Event(WEBVIEW_DEVICE_REQUEST_EVENT, { cancelable: true }),
          {
            cancel: () => undefined,
            choose: (ids: readonly number[]) => {
              answers.push(`choose ${ids.join(",")}`);
            },
            devices: () => [{ id: 1, name: "Nano X" }],
            listed: true,
            multiple: false,
            title: "Blocker wants to connect to a HID device",
          },
        ),
      );

      await userEvent.click(
        await screen.findByRole("radio", { name: "Nano X" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Connect" }));

      expect(answers).toStrictEqual(["choose 1"]);
    });
  });

  // A password manager's popup confirms a delete.
  describe("a dialog from the popup", () => {
    it("is answered over it, naming the extension", async () => {
      const answers: string[] = [];
      render(
        <ExtensionAction
          domicile={NO_DOMICILE}
          extension={blocker}
          onActivate={() => undefined}
          onOpen={() => undefined}
          opened={OPEN}
        />,
      );
      fireEvent(
        await popupView(),
        Object.assign(new Event(WEBVIEW_DIALOG_EVENT, { cancelable: true }), {
          accept: () => undefined,
          defaultValue: "",
          dialogType: "confirm",
          dismiss: () => {
            answers.push("dismiss");
          },
          message: "Delete this item?",
          origin: "chrome-extension://blocker",
        }),
      );

      await userEvent.click(
        within(
          await screen.findByRole("alertdialog", { name: "Blocker says" }),
        ).getByRole("button", { name: "Cancel" }),
      );

      expect(answers).toStrictEqual(["dismiss"]);
    });
  });

  // A popup's Import and Export buttons.
  describe("a file request from the popup", () => {
    it("asks over the popup, and gives the keyboard back once answered", async () => {
      const answers: string[] = [];
      const closed: (ExtensionPopup | undefined)[] = [];
      const view = await renderLoading(new FakeDesktop().domicile, (popup) => {
        closed.push(popup);
      });
      finishLoading(view);

      askFile(view, answers);
      const box = await screen.findByRole("combobox", {
        name: "Filter or go to a path",
      });
      await waitFor(() => {
        expect(box).toHaveFocus();
      });
      await userEvent.keyboard("{Escape}");

      expect(answers).toStrictEqual(["cancel"]);
      expect(closed).toStrictEqual([]);
      expect(view).toHaveFocus();
    });

    // The popup may open a dialog while its picker is up.
    it("draws one dialog beside it", async () => {
      const view = await renderLoading(new FakeDesktop().domicile);
      finishLoading(view);

      askFile(view, []);
      await screen.findByRole("combobox", { name: "Filter or go to a path" });
      fireEvent(
        view,
        Object.assign(new Event(WEBVIEW_DIALOG_EVENT, { cancelable: true }), {
          accept: () => undefined,
          defaultValue: "Ada",
          dialogType: "prompt",
          dismiss: () => undefined,
          message: "Your name?",
          origin: "chrome-extension://blocker",
        }),
      );

      expect(
        await screen.findAllByRole("alertdialog", { name: "Blocker says" }),
      ).toHaveLength(1);
      fireEvent(view, new Event(WEBVIEW_DIALOG_WITHDRAWN_EVENT));

      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
  });

  describe("a form control's picker from the popup", () => {
    it("chooses its value over the popup", async () => {
      const answers: string[] = [];
      const view = await renderLoading();
      fireEvent(
        view,
        Object.assign(new Event(WEBVIEW_PICKER_EVENT, { cancelable: true }), {
          anchorHeight: 20,
          anchorWidth: 80,
          anchorX: 10,
          anchorY: 40,
          cancel: () => undefined,
          choose: (value: string) => {
            answers.push(value);
          },
          kind: "list",
          labels: ["", ""],
          max: "",
          min: "",
          options: ["Blink", "Gecko"],
          step: "",
          value: "",
        }),
      );

      await userEvent.click(
        await screen.findByRole("option", { name: "Gecko" }),
      );

      expect(answers).toStrictEqual(["Gecko"]);
    });
  });

  describe("a right click in the popup", () => {
    it("opens its page's menu, without what a browser window does", async () => {
      const ran: string[] = [];
      const view = await renderLoading();
      fireEvent(
        view,
        Object.assign(new Event(WEBVIEW_CONTEXT_MENU_EVENT), {
          canCopy: false,
          canCut: false,
          canDelete: false,
          canPaste: false,
          canPictureInPicture: false,
          canRedo: false,
          canSelectAll: false,
          canUndo: false,
          extensionItems: "[]",
          hasImageContents: false,
          inPictureInPicture: false,
          isEditable: false,
          linkUrl: "https://example.com/",
          mediaType: "none",
          misspelledWord: "",
          run: (action: string) => {
            ran.push(action);
          },
          selectionText: "",
          spellingSuggestions: [],
          srcUrl: "",
          x: 10,
          y: 10,
        }),
      );

      const copy = await screen.findByRole("menuitem", {
        name: "Copy link address",
      });
      expect(screen.getAllByRole("menuitem")).toHaveLength(2);
      await userEvent.click(copy);

      expect(ran).toStrictEqual(["copy-link-address"]);
    });
  });
});
