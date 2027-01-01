import { describe, expect, it } from "bun:test";
import type { Result } from "@cprussin/option-result";
import { Err, None, Ok, Some } from "@cprussin/option-result";
import type { MenuEntry, watchMenu } from "@domicile-desktop/sdk/dbusmenu";
import { MenuEntry as Entry, ToggleKind } from "@domicile-desktop/sdk/dbusmenu";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import type { SystemError } from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";
import type { TrayAction, TrayItem } from "@domicile-desktop/sdk/tray";
import type { ThemedIcon } from "@domicile-desktop/system-apps/app-icons";
import { spyOnConsoleError } from "@domicile-desktop/test-support/console-error";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { MenuIcons } from "./menu-icons";
import { TrayIcon } from "./TrayIcon";

/** An application with an image and a menu. */
const network: TrayItem = {
  bus: ":1.42",
  icon: "data:image/png;base64,iVBORw0KGgo=",
  id: ":1.42/org/ayatana/nm",
  itemIsMenu: false,
  menu: "/MenuBar",
  title: "Wired connection 1",
};

/** An application whose image the compositor could not decode, with no menu. */
const sync: TrayItem = {
  bus: "org.kde.StatusNotifierItem-4071-1",
  icon: undefined,
  id: "org.kde.StatusNotifierItem-4071-1/StatusNotifierItem",
  itemIsMenu: false,
  menu: undefined,
  title: "Syncthing",
};

const item = (
  id: number,
  label: string,
  more: Partial<Omit<Parameters<typeof Entry.Item>[0], "id" | "label">> = {},
) =>
  Entry.Item({
    enabled: true,
    icon: undefined,
    id,
    image: undefined,
    label,
    mnemonic: undefined,
    submenu: undefined,
    toggle: undefined,
    ...more,
  });

/** {@link network}'s menu, as `watchMenu` reads it. */
const MENU: readonly MenuEntry[] = [
  item(1, "Open"),
  item(2, "Disconnect", { enabled: false }),
  Entry.Separator(3),
  item(4, "Notifications", {
    toggle: { checked: true, kind: ToggleKind.Checkmark },
  }),
  item(5, "Mode", {
    submenu: [
      item(6, "Automatic", {
        toggle: { checked: false, kind: ToggleKind.Radio },
      }),
      item(7, "Manual", {
        toggle: { checked: true, kind: ToggleKind.Radio },
      }),
    ],
  }),
];

/** A host that resolves with the first click the tray forwards. */
const clicked = (): {
  domicile: Domicile;
  click: Promise<[string, TrayAction]>;
} => {
  let heard: (click: [string, TrayAction]) => void = () => undefined;
  const click = new Promise<[string, TrayAction]>((resolve) => {
    heard = resolve;
  });
  const domicile = {
    session: new FakeDesktop().domicile.session,
    tray: {
      activate: (id: string, action: TrayAction) => {
        heard([id, action]);
      },
    },
  } as unknown as Domicile;
  return { click, domicile };
};

/** A host for tests that ignore clicks. */
const NO_DOMICILE = {
  session: new FakeDesktop().domicile.session,
  tray: { activate: () => undefined },
} as unknown as Domicile;

/**
 * A `watchMenu` that reports `menu` at once, and the requests made of it.
 * Each request answers `answer`.
 */
const watching = (
  menu: Result<readonly MenuEntry[], SystemError>,
  answer: Result<never, SystemError> | undefined = undefined,
) => {
  const asked: [string, number | string][] = [];
  const stopped = Promise.withResolvers<void>();
  const watch: typeof watchMenu = (_system, address, onMenu) => {
    asked.push(["watch", `${address.bus}${address.path}`]);
    onMenu(menu);
    return {
      aboutToShow: (id) => {
        asked.push(["aboutToShow", id]);
        return Promise.resolve(answer ?? Ok("shown"));
      },
      click: (id) => {
        asked.push(["click", id]);
        return Promise.resolve(answer ?? Ok("clicked"));
      },
      stop: () => {
        stopped.resolve();
      },
    };
  };
  return { asked, stopped: stopped.promise, watch };
};

const renderIcon = (shown: TrayItem) => {
  render(<TrayIcon domicile={NO_DOMICILE} item={shown} />);
};

/** Renders `shown`'s icon, resolving with the first click it forwards. */
const iconOf = (shown: TrayItem, watch?: typeof watchMenu) => {
  const { click, domicile } = clicked();
  render(<TrayIcon domicile={domicile} item={shown} watch={watch} />);
  return click;
};

/** A theme with `pictures`, by icon name. */
const themed =
  (pictures: Readonly<Record<string, ThemedIcon>>): MenuIcons =>
  () =>
    Promise.resolve(
      Ok((name: string) => {
        const picture = pictures[name];
        return Promise.resolve(
          Ok(picture === undefined ? None<ThemedIcon>() : Some(picture)),
        );
      }),
    );

/** Opens {@link network}'s menu with the secondary button. */
const openMenu = async (
  watch: typeof watchMenu,
  icons: MenuIcons = themed({}),
) => {
  render(
    <TrayIcon
      domicile={NO_DOMICILE}
      icons={icons}
      item={network}
      watch={watch}
    />,
  );
  fireEvent.contextMenu(screen.getByRole("button", { name: network.title }));
  return await screen.findByRole("menu", { name: network.title });
};

describe("TrayIcon", () => {
  describe("rendering", () => {
    it("shows the picture, named by its title", () => {
      renderIcon(network);

      expect(
        screen
          .getByRole("button", { name: "Wired connection 1" })
          .querySelector("img")
          ?.getAttribute("src"),
      ).toBe(network.icon);
    });

    it("draws the first letter of the title for an icon with no picture", () => {
      renderIcon(sync);

      const button = screen.getByRole("button", { name: "Syncthing" });
      expect(button.querySelector("img")).toBeNull();
      expect(button.textContent).toBe("S");
    });
  });

  describe("the keyboard", () => {
    it("goes back to the window while the button is still down", async () => {
      renderIcon(network);
      const button = screen.getByRole("button", { name: network.title });
      // As in the engine, the press itself focuses the button.
      const focused = new Promise((resolve) => {
        button.addEventListener("focus", resolve);
      });

      await userEvent.pointer({ keys: "[MouseLeft>]", target: button });
      await focused;

      await waitFor(() => {
        expect(document.body).toHaveFocus();
      });
    });

    it("stays with the button of an item that is only a menu", async () => {
      renderIcon({ ...network, itemIsMenu: true });
      const button = screen.getByRole("button", { name: network.title });

      await userEvent.pointer({ keys: "[MouseLeft>]", target: button });
      // After any timer the press set.
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });

      expect(button).toHaveFocus();
    });
  });

  describe("clicking", () => {
    it("activates an icon on the primary button", async () => {
      const click = iconOf(network);

      fireEvent.click(screen.getByRole("button", { name: network.title }));

      expect(await click).toStrictEqual([network.id, "primary"]);
    });

    it("asks a menuless application for its menu on the secondary button", async () => {
      const click = iconOf(sync);

      fireEvent.contextMenu(screen.getByRole("button", { name: sync.title }));

      expect(await click).toStrictEqual([sync.id, "context"]);
    });

    it("keeps the page's own menu away from the secondary button", () => {
      renderIcon(sync);

      // `false` means the default was prevented, so the engine's context menu
      // does not open over the application's.
      expect(
        fireEvent.contextMenu(screen.getByRole("button", { name: sync.title })),
      ).toBe(false);
    });

    it("asks a menuless icon that is only a menu for its menu on the primary button", async () => {
      const click = iconOf({ ...sync, itemIsMenu: true });

      fireEvent.click(screen.getByRole("button", { name: sync.title }));

      expect(await click).toStrictEqual([sync.id, "context"]);
    });

    it("secondary-activates an icon on the middle button", async () => {
      const click = iconOf(network);

      fireEvent(
        screen.getByRole("button", { name: network.title }),
        new MouseEvent("auxclick", { bubbles: true, button: 1 }),
      );

      expect(await click).toStrictEqual([network.id, "secondary"]);
    });
  });

  describe("the application's menu", () => {
    it("opens on the secondary button and draws its entries", async () => {
      const { asked, watch } = watching(Ok(MENU));

      await openMenu(watch);

      expect(
        screen.getAllByRole("menuitem").map((entry) => entry.textContent),
      ).toStrictEqual(["Open", "Disconnect", "Mode"]);
      expect(
        screen.getByRole("menuitem", { name: "Disconnect" }),
      ).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByRole("separator")).toBeInTheDocument();
      expect(
        screen.getByRole("menuitemcheckbox", { name: "Notifications" }),
      ).toHaveAttribute("aria-checked", "true");
      expect(asked).toStrictEqual([
        ["watch", ":1.42/MenuBar"],
        ["aboutToShow", 0],
      ]);
    });

    it("opens on the primary button for an icon that is only a menu", async () => {
      const { watch } = watching(Ok(MENU));
      render(
        <TrayIcon
          domicile={NO_DOMICILE}
          icons={themed({})}
          item={{ ...network, itemIsMenu: true }}
          watch={watch}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: network.title }));

      expect(
        await screen.findByRole("menu", { name: network.title }),
      ).toBeInTheDocument();
    });

    it("clicks the entry chosen, then closes and stops watching", async () => {
      const user = userEvent.setup();
      const { asked, stopped, watch } = watching(Ok(MENU));
      await openMenu(watch);

      await user.click(screen.getByRole("menuitem", { name: "Open" }));

      await stopped;
      expect(asked).toContainEqual(["click", 1]);
    });

    it("clicks a toggle", async () => {
      const user = userEvent.setup();
      const { asked, watch } = watching(Ok(MENU));
      await openMenu(watch);

      await user.click(
        screen.getByRole("menuitemcheckbox", { name: "Notifications" }),
      );

      expect(asked).toContainEqual(["click", 4]);
    });

    it("prepares a submenu and draws its radio items", async () => {
      const user = userEvent.setup();
      const { asked, watch } = watching(Ok(MENU));
      await openMenu(watch);

      await user.click(screen.getByRole("menuitem", { name: "Mode" }));

      expect(
        await screen.findByRole("menuitemradio", { name: "Manual" }),
      ).toHaveAttribute("aria-checked", "true");
      expect(
        screen.getByRole("menuitemradio", { name: "Automatic" }),
      ).toHaveAttribute("aria-checked", "false");
      expect(asked).toContainEqual(["aboutToShow", 5]);
    });

    it("draws entries' icons: the theme's by name, else the application's picture", async () => {
      const picture = "data:image/png;base64,cGljdHVyZQ==";
      const wired = "data:image/png;base64,d2lyZWQ=";
      const { watch } = watching(
        Ok([
          item(1, "Wired", { icon: "network-wired", image: picture }),
          item(2, "Mute", { icon: "not-installed", image: picture }),
          item(3, "Quit"),
        ]),
      );

      await openMenu(
        watch,
        themed({ "network-wired": { symbolic: false, url: wired } }),
      );

      const icon = (name: string) =>
        within(screen.getByRole("menuitem", { name })).queryByRole(
          "presentation",
        );
      await waitFor(() => {
        expect(icon("Wired")).toHaveAttribute("src", wired);
      });
      expect(icon("Mute")).toHaveAttribute("src", picture);
      expect(icon("Quit")).toBeNull();
    });

    it("tints a symbolic icon to the entry's text", async () => {
      const exit = "data:image/svg+xml;base64,ZXhpdA==";
      const { watch } = watching(
        Ok([item(1, "Quit", { icon: "application-exit" })]),
      );

      await openMenu(
        watch,
        themed({ "application-exit": { symbolic: true, url: exit } }),
      );

      await waitFor(() => {
        expect(
          within(screen.getByRole("menuitem", { name: "Quit" })).getByRole(
            "presentation",
          ).style.maskImage,
        ).toBe(`url("${exit}")`);
      });
    });

    it("logs icons the desktop refused to read", async () => {
      const logged = Promise.withResolvers<unknown[]>();
      spyOnConsoleError().mockImplementationOnce((...args) => {
        logged.resolve(args);
      });
      const { watch } = watching(Ok([item(1, "Mute", { icon: "muted" })]));

      await openMenu(watch, () =>
        Promise.resolve(
          Err({ kind: SystemErrorKind.Locked, message: "locked" }),
        ),
      );

      expect(await logged.promise).toStrictEqual([
        "[sdk]",
        "Could not read a tray menu's icons",
        expect.stringContaining("could not read the icons: locked"),
      ]);
    });

    it("chooses entries and opens submenus by their mnemonics", async () => {
      const user = userEvent.setup();
      const { asked, watch } = watching(
        Ok([
          item(1, "Open", { mnemonic: 0 }),
          item(5, "Mode", {
            mnemonic: 0,
            submenu: [
              item(6, "Automatic", {
                mnemonic: 0,
                toggle: { checked: false, kind: ToggleKind.Radio },
              }),
            ],
          }),
        ]),
      );
      await openMenu(watch);

      await user.keyboard("m");
      // The rest of "Automatic", after its underlined letter.
      await screen.findByText("utomatic");
      await user.keyboard("a");

      await waitFor(() => {
        expect(asked).toContainEqual(["click", 6]);
      });
      expect(asked).toContainEqual(["aboutToShow", 5]);
    });

    it("says when the menu cannot be read", async () => {
      const { watch } = watching(
        Err({
          kind: SystemErrorKind.Dbus,
          message: "org.freedesktop.DBus.Error.ServiceUnknown: gone",
        }),
      );

      await openMenu(watch);

      expect(
        screen.getByRole("menuitem", { name: "Menu unavailable" }),
      ).toHaveAttribute("aria-disabled", "true");
    });

    it("sends the secondary click when nothing serves the menu", async () => {
      const refused = Err<never, SystemError>({
        kind: SystemErrorKind.Dbus,
        message: "org.freedesktop.DBus.Error.UnknownMethod: no GetLayout",
      });
      const { click, domicile } = clicked();
      // `aboutToShow`'s.
      spyOnConsoleError().mockImplementationOnce(() => undefined);
      const { stopped, watch } = watching(refused, refused);
      render(<TrayIcon domicile={domicile} item={network} watch={watch} />);

      fireEvent.contextMenu(screen.getByRole("button"));

      expect(await click).toStrictEqual([network.id, "context"]);
      await stopped;
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it("logs a request the application refused", async () => {
      const user = userEvent.setup();
      const refused: SystemError = {
        kind: SystemErrorKind.Dbus,
        message: "org.freedesktop.DBus.Error.UnknownMethod: no Event",
      };
      const logged = Promise.withResolvers<unknown[]>();
      const { watch } = watching(Ok(MENU), Err(refused));
      // The first is `aboutToShow`'s, on opening.
      spyOnConsoleError()
        .mockImplementationOnce(() => undefined)
        .mockImplementationOnce((...args) => {
          logged.resolve(args);
        });
      await openMenu(watch);

      await user.click(screen.getByRole("menuitem", { name: "Open" }));

      expect(await logged.promise).toStrictEqual([
        "[tray]",
        "A tray menu refused a request",
        JSON.stringify(refused),
      ]);
    });
  });
});
