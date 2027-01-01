import { describe, expect, it } from "bun:test";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import {
  WEBVIEW_CONTEXT_MENU_EVENT,
  WEBVIEW_DIALOG_EVENT,
  WEBVIEW_FILE_CHOOSER_EVENT,
  WEBVIEW_GUEST_KEYDOWN_EVENT,
  WEBVIEW_PAGE_CHANGE_EVENT,
  WEBVIEW_PERMISSION_REQUEST_EVENT,
  WEBVIEW_SIGN_IN_EVENT,
  WEBVIEW_SIGN_IN_WITHDRAWN_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { FakeDomicile } from "@domicile-desktop/sdk-react/fake-domicile";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { AddressForm } from "./AddressForm";
import { DeskProvider, useDeskState } from "./desk";
import { fakeScreen } from "./fake-screen";
import { WindowKind } from "./open-window";
import { PagePane } from "./PagePane";

const SCREEN = fakeScreen();

const reported: unknown[] = [];

const Shell = () => {
  const desk = useDeskState();
  const windows = desk.windows.map((window) =>
    window.kind === WindowKind.Page ? (
      <div data-window={window.id} key={window.id}>
        <PagePane
          fullscreen={false}
          onFullscreen={(fullscreen) => {
            reported.push(fullscreen);
          }}
          resizing={false}
          screen={SCREEN.name}
          seen
          toolbar={(page) => <AddressForm page={page} />}
          window={window}
        />
      </div>
    ) : undefined,
  );
  return <DeskProvider value={desk}>{windows}</DeskProvider>;
};

const page = (fields: Parameters<FakeDesktop["openBrowser"]>[1] = {}) => {
  const fake = new FakeDesktop();
  fake.set({ browser: { windows: [] }, displays: { list: [SCREEN] } });
  render(
    <FakeDomicile fake={fake}>
      <Shell />
    </FakeDomicile>,
  );
  act(() => {
    fake.openBrowser("https://example.com/a", fields);
  });
  const view = document.querySelector("webview");
  if (view === null) {
    throw new Error("the page is not drawn");
  }
  const calls: unknown[][] = [];
  Object.assign(view, {
    find: (...of: unknown[]) => {
      calls.push(["find", ...of]);
    },
    stopFinding: () => {
      calls.push(["stopFinding"]);
    },
    url: "https://example.com/a",
  });
  act(() => {
    view.dispatchEvent(new Event(WEBVIEW_PAGE_CHANGE_EVENT));
  });
  return {
    calls,
    fake,
    press: (key: string, held: KeyboardEventInit = {}) => {
      act(() => {
        view.dispatchEvent(
          new KeyboardEvent(WEBVIEW_GUEST_KEYDOWN_EVENT, {
            ctrlKey: true,
            key,
            ...held,
          }),
        );
      });
    },
    view,
  };
};

describe("PagePane", () => {
  it("is not full screen while its element has yet to say", () => {
    reported.length = 0;
    page();
    expect(reported).toStrictEqual([false]);
  });

  it("shows the page's address, and goes where one is typed", () => {
    const { view } = page();
    const address = screen.getByLabelText("Address");
    expect(address).toHaveValue("example.com/a");
    fireEvent.focus(address);
    expect(address).toHaveValue("https://example.com/a");
    fireEvent.change(address, { target: { value: "nixos.org" } });
    fireEvent.submit(address);
    expect(view.getAttribute("src") ?? view.src).toBe("https://nixos.org");
  });

  it("gives the page the keyboard back once its question is answered", () => {
    const { view } = page();
    // happy-dom focuses only what has a tabindex.
    view.tabIndex = -1;
    act(() => {
      view.dispatchEvent(
        Object.assign(new Event(WEBVIEW_DIALOG_EVENT, { cancelable: true }), {
          accept: () => undefined,
          defaultValue: "",
          dialogType: "alert",
          dismiss: () => undefined,
          message: "Hello",
          origin: "https://example.com",
        }),
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(view).toHaveFocus();
  });

  it("puts the caret in the address on Ctrl+L", () => {
    const { press } = page();
    press("l");
    expect(screen.getByLabelText("Address")).toHaveFocus();
  });

  it("reloads once while Ctrl+R is held", () => {
    const { calls, press, view } = page();
    view.reload = () => {
      calls.push(["reload"]);
    };
    press("r");
    press("r", { repeat: true });
    expect(calls).toStrictEqual([["reload"]]);
  });

  it("leaves the keyboard in the window the user is in as another page asks", () => {
    const { fake, view } = page();
    act(() => {
      fake.openBrowser("https://example.org/");
    });
    const typing = screen.getAllByLabelText("Address")[1];
    act(() => {
      typing?.focus();
    });
    act(() => {
      view.dispatchEvent(
        Object.assign(new Event(WEBVIEW_PERMISSION_REQUEST_EVENT), {
          allow: () => undefined,
          deny: () => undefined,
          dismiss: () => undefined,
          origin: "https://example.com",
          permissions: ["location"],
        }),
      );
    });
    expect(screen.getByRole("dialog")).toHaveTextContent("example.com");
    expect(typing).toHaveFocus();
  });

  it("finds in the page, until Escape", () => {
    const { calls, press } = page();
    press("f");
    const find = screen.getByLabelText("Find in page");
    expect(find).toHaveFocus();
    fireEvent.change(find, { target: { value: "map" } });
    fireEvent.submit(find);
    fireEvent.keyDown(find, { key: "Escape" });
    expect(calls).toEqual([
      ["find", "map", false],
      ["find", "map", false],
      ["stopFinding"],
    ]);
    expect(screen.queryByLabelText("Find in page")).toBeNull();
  });

  it("asks what the page asks over it", () => {
    const { view } = page();
    act(() => {
      view.dispatchEvent(
        Object.assign(new Event(WEBVIEW_DIALOG_EVENT, { cancelable: true }), {
          accept: () => undefined,
          defaultValue: "",
          dialogType: "alert",
          dismiss: () => undefined,
          message: "Hello",
          origin: "https://example.com",
        }),
      );
    });
    expect(screen.getByRole("dialog")).toHaveTextContent("Hello");
  });

  it("picks the file its page asks for", async () => {
    const { view } = page();
    await picksFile(view);
  });

  it("picks the file a view its app lays over the page asks for", async () => {
    const { fake } = page();
    const [app] = fake.domicile.browser.windows ?? [];
    if (app === undefined) {
      throw new Error("no browser window opened");
    }
    act(() => {
      fake.set({
        browser: {
          views: [{ ...app, id: "9", isHidden: false, parent: app.id }],
        },
      });
    });
    const over = document.querySelector('webview[window="9"]');
    if (over === null) {
      throw new Error("the view is not drawn");
    }
    await picksFile(over);
  });

  it("opens a private page's link in its private profile", () => {
    const { fake, view } = page({ isPrivate: true, profile: "secret" });
    rightClickLink(view);
    fireEvent.click(screen.getByRole("menuitem", { name: OPEN_LINK }));
    expect(opened(fake)).toEqual([
      ["https://example.com/b", { profile: "secret" }],
    ]);
  });

  it("opens any other page's link in its site's profile", () => {
    const { fake, view } = page({ profile: "work" });
    rightClickLink(view);
    fireEvent.click(screen.getByRole("menuitem", { name: OPEN_LINK }));
    expect(opened(fake)).toEqual([["https://example.com/b", {}]]);
  });

  it("hides from an agent what names a private page", () => {
    page({ isPrivate: true });
    expect(
      screen.getByLabelText("Address").closest("[data-domicile-private]"),
    ).not.toBeNull();
  });

  it("hides nothing of any other page", () => {
    page();
    expect(document.querySelector("[data-domicile-private]")).toBeNull();
  });

  it("asks for another sign-in at the same site with an empty form", () => {
    const { view } = page();
    const asks = (realm: string) => {
      view.dispatchEvent(
        Object.assign(new Event(WEBVIEW_SIGN_IN_EVENT, { cancelable: true }), {
          dismiss: () => undefined,
          proxy: false,
          realm,
          secure: true,
          signIn: () => undefined,
          url: "https://files.example/",
        }),
      );
    };
    act(() => {
      asks("Ada's files");
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "hunter2" },
    });
    // The engine withdraws one for a newer one in one go.
    act(() => {
      view.dispatchEvent(new Event(WEBVIEW_SIGN_IN_WITHDRAWN_EVENT));
      asks("Ben's files");
    });

    expect(screen.getByLabelText("Password")).toHaveProperty("value", "");
  });
});

/** Asks for a file from `view`, as the engine does, and cancels the picker. */
const picksFile = async (view: Element): Promise<void> => {
  const canceled = Promise.withResolvers<void>();
  const asked = Object.assign(
    new Event(WEBVIEW_FILE_CHOOSER_EVENT, { bubbles: true, cancelable: true }),
    {
      accept: [],
      cancel: () => {
        canceled.resolve();
      },
      choose: () => undefined,
      currentFolder: "",
      home: "/home/ada",
      mode: "open",
      suggestedName: "",
    },
  );
  act(() => {
    view.dispatchEvent(asked);
  });
  // The engine cancels a request nothing claims.
  expect(asked.defaultPrevented).toBe(true);
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await canceled.promise;
};

const OPEN_LINK = /open link/i;

const opened = (fake: FakeDesktop): readonly unknown[] =>
  fake.calls
    .filter(([name]) => name === "browser.open")
    .map(([, ...given]) => given);

const LINK_MENU = {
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
  linkUrl: "https://example.com/b",
  mediaType: "none",
  misspelledWord: "",
  selectionText: "",
  spellingSuggestions: [],
  srcUrl: "",
  x: 1,
  y: 1,
};

const rightClickLink = (view: Element) => {
  act(() => {
    view.dispatchEvent(
      Object.assign(new Event(WEBVIEW_CONTEXT_MENU_EVENT), LINK_MENU),
    );
  });
};
