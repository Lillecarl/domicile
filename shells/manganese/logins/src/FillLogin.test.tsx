import { afterEach, describe, expect, it, jest, mock } from "bun:test";
import {
  OnOneScreen,
  SCREEN,
} from "@domicile-desktop/manganese-window-management/screens/fixture";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import type {
  WebViewLogin,
  WebViewLoginRequest,
} from "@domicile-desktop/sdk/webview-element";
import { WEBVIEW_PAGE_CHANGE_EVENT } from "@domicile-desktop/sdk/webview-element";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { FillLogin } from "./FillLogin";
import type { FoundLogin } from "./find-login";
import { Asking } from "./useLogins";

const FOUND: FoundLogin = {
  fill: () => Promise.resolve(true),
  password: true,
  site: undefined,
  url: "https://org-gnome-geary.domicile-app/",
  username: true,
};

const ASKED = {
  app: { icon: undefined, name: "Geary" },
  login: FOUND,
  window: "app:7",
};

const MANAGER = {
  chord: undefined,
  command: "autofill_login",
  counts: true,
  id: "bitwarden",
};

const show = (asking: Asking | undefined, fake = new FakeDesktop()) => {
  const calls = {
    onCancel: mock(),
    onLeftToUser: mock(),
    onLogin: mock(),
  };
  const fillLogin = (now: Asking | undefined) => (
    <FillLogin
      asking={now}
      domicile={fake.domicile}
      profile="Work"
      screen={SCREEN}
      {...calls}
    />
  );
  const { rerender } = render(fillLogin(asking), { wrapper: OnOneScreen });
  return {
    ...calls,
    /** Asks for `next` instead, or nothing. */
    turnTo: (next: Asking | undefined) => {
      rerender(fillLogin(next));
    },
  };
};

/** The view asked in, loaded, and each side of what it was asked. */
const loaded = async () => {
  const view = await waitFor(() => {
    const found = document.querySelector("webview");
    if (found === null) {
      throw new Error("no view yet");
    } else {
      return found;
    }
  });
  const asked: WebViewLoginRequest[] = [];
  const clicked: string[] = [];
  let answer: (login: WebViewLogin | null) => void = () => undefined;
  Object.assign(view, {
    askForLogin: (request: WebViewLoginRequest) => {
      asked.push(request);
      return new Promise<WebViewLogin | null>((resolve) => {
        answer = resolve;
      });
    },
    clickMatch: (selector: string) => {
      clicked.push(selector);
      return Promise.resolve(true);
    },
    loading: false,
    url: "about:blank",
  });
  await act(async () => {
    view.dispatchEvent(new Event(WEBVIEW_PAGE_CHANGE_EVENT));
    await Promise.resolve();
  });
  return {
    answers: async (login: WebViewLogin | null) => {
      await act(async () => {
        answer(login);
        await new Promise((resolve) => {
          setTimeout(resolve, 0);
        });
      });
    },
    asked,
    clicked,
    view,
  };
};

afterEach(() => {
  jest.useRealTimers();
  cleanup();
});

describe(FillLogin, () => {
  it("shows nothing until a login is asked for", () => {
    show(undefined);

    expect(document.querySelector("webview")).toBeNull();
  });

  it.each([
    ["unseen", Asking.Quiet(ASKED, MANAGER)],
    ["in the panel", Asking.Panel(ASKED)],
  ])(
    "leaves the page asked on %s to the manager for a while, without the keyboard",
    async (_, asking) => {
      const { onLogin, turnTo } = show(asking);
      const { answers, view } = await loaded();
      view.tabIndex = 0;
      view.focus();
      expect(view).toHaveFocus();
      jest.useFakeTimers();

      turnTo(undefined);

      expect(view).toBeInTheDocument();
      expect(view).not.toHaveFocus();
      for (const ms of [499, 500]) {
        await act(() => {
          jest.advanceTimersByTime(ms);
          return Promise.resolve();
        });
      }
      expect(view).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(view).not.toBeInTheDocument();
      // As in rest-on.ts: a zero-delay timer left pending would hold up others.
      act(() => {
        jest.advanceTimersByTime(0);
      });
      jest.useRealTimers();
      await answers({ password: "pw" });
      expect(onLogin).not.toHaveBeenCalled();
    },
  );

  it("asks on a page of its own while the one just filled is left", async () => {
    const { turnTo } = show(Asking.Quiet(ASKED, MANAGER));
    const { answers, asked, view } = await loaded();
    await waitFor(() => {
      expect(asked).toHaveLength(1);
    });
    await answers({ password: "pw" });
    turnTo(undefined);

    turnTo(Asking.Panel(ASKED));

    const pages = [...document.querySelectorAll("webview")];
    expect(pages).toHaveLength(2);
    expect(pages[0]).toBe(view);
    expect(screen.getByRole("dialog")).toContainElement(pages[1] ?? null);
  });

  // Bitwarden forgets which field has the keyboard, in every tab, as a page
  // goes, and its menu then has no logins to show.
  it.each([
    [
      "the unseen page as it turns to the panel",
      [Asking.Quiet(ASKED, MANAGER)],
    ],
    ["a panel's page called off", [Asking.Panel(ASKED), undefined]],
  ])("removes %s, which filled nothing", (_, before) => {
    const { turnTo } = show(undefined);
    for (const asking of before) {
      turnTo(asking);
    }

    turnTo(Asking.Panel({ ...ASKED }));

    const pages = [...document.querySelectorAll("webview")];
    expect(pages).toHaveLength(1);
    expect(screen.getByRole("dialog")).toContainElement(pages[0] ?? null);
  });

  describe("unseen", () => {
    it("asks in the profile's own view, and answers what was filled", async () => {
      const { onLogin } = show(Asking.Quiet(ASKED, MANAGER));
      const { answers, asked, view } = await loaded();

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(view).toHaveAttribute("profile", "Work");
      await waitFor(() => {
        expect(asked).toMatchObject([{ title: "Geary", url: FOUND.url }]);
      });

      await answers({ password: "pw" });

      expect(onLogin).toHaveBeenCalledWith({ password: "pw" });
    });

    it("leaves it to the user when nothing fills it", async () => {
      jest.useFakeTimers();
      const { onLeftToUser, onLogin } = show(Asking.Quiet(ASKED, MANAGER));

      await act(async () => {
        jest.advanceTimersByTime(1000);
        for (let turn = 0; turn < 20; turn += 1) {
          await Promise.resolve();
        }
      });

      expect(onLeftToUser).toHaveBeenCalledTimes(1);
      expect(onLogin).not.toHaveBeenCalled();
    });
  });

  describe("in the panel", () => {
    it("names the app and asks for the fields its form has", async () => {
      show(Asking.Panel({ ...ASKED, login: { ...FOUND, username: false } }));
      const { asked } = await loaded();

      expect(screen.getByRole("dialog")).toHaveAccessibleName(
        /Sign in to Geary/,
      );
      expect(
        screen.getByText("Your password manager fills this for the app"),
      ).toBeVisible();
      await waitFor(() => {
        expect(asked).toHaveLength(1);
      });
      expect(asked[0]).toMatchObject({
        password: "Password",
        submit: "Fill in",
        url: FOUND.url,
      });
      expect(asked[0]?.username).toBeUndefined();
    });

    it("names the site whose login it uses", () => {
      show(
        Asking.Panel({ ...ASKED, login: { ...FOUND, site: "example.com" } }),
      );

      expect(screen.getByText("Uses your login for example.com")).toBeVisible();
    });

    it("presses the form's own button, and answers what it holds", async () => {
      const user = userEvent.setup();
      const { onLogin } = show(Asking.Panel(ASKED));
      const { answers, clicked } = await loaded();

      await user.click(screen.getByRole("button", { name: "Fill in" }));
      expect(clicked).toEqual(["button"]);
      await answers({ password: "pw", username: "alex" });

      expect(onLogin).toHaveBeenCalledWith({
        password: "pw",
        username: "alex",
      });
    });

    it("is called off by Cancel, and answers nothing when its view goes", async () => {
      const user = userEvent.setup();
      const { onCancel, onLogin } = show(Asking.Panel(ASKED));
      const { answers } = await loaded();

      await user.click(screen.getByRole("button", { name: "Cancel" }));
      await answers(null);

      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(onLogin).not.toHaveBeenCalled();
    });

    it("is called off by Escape, which its page would keep", async () => {
      const fake = new FakeDesktop();
      const { onCancel } = show(Asking.Panel(ASKED), fake);
      await loaded();
      expect(fake.calls).toContainEqual(["keyboard.grab", "Escape"]);

      fake.press("Meta+Left");
      expect(onCancel).not.toHaveBeenCalled();
      fake.press("Escape");
      expect(onCancel).toHaveBeenCalledTimes(1);

      cleanup();
      expect(fake.calls).toContainEqual(["keyboard.ungrab", "Escape"]);
    });

    it("is marked private, so agents' screenshots hide it", async () => {
      show(Asking.Panel(ASKED));
      const { view } = await loaded();

      expect(view.closest("[data-domicile-private]")).not.toBeNull();
    });
  });
});
