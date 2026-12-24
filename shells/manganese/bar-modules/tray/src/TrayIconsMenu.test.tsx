import { describe, expect, it } from "bun:test";
import { None, Ok } from "@cprussin/option-result";
import { appMenu } from "@domicile-desktop/sdk/app-menu";
import type { watchMenu } from "@domicile-desktop/sdk/dbusmenu";
import { MenuEntry } from "@domicile-desktop/sdk/dbusmenu";
import type { BrowserProfile } from "@domicile-desktop/sdk/desktop/browser";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type {
  Extension,
  InstalledExtension,
} from "@domicile-desktop/sdk/extension";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import type { TrayItem } from "@domicile-desktop/sdk/tray";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { TrayIconsMenu } from "./TrayIconsMenu";
import { extensionKey, statusNotifierKey } from "./tray-entry";

const ICON = "data:image/png;base64,iVBORw0KGgo=";

const sync: TrayItem = {
  bus: ":1.9",
  icon: ICON,
  id: "syncthing",
  itemIsMenu: false,
  menu: undefined,
  title: "Syncthing",
};

/** An application whose menu holds one entry, Open. */
const network: TrayItem = {
  bus: ":1.42",
  icon: ICON,
  id: "network",
  itemIsMenu: false,
  menu: "/MenuBar",
  title: "Network",
};

/** A `watchMenu` that reports {@link network}'s menu, and records its clicks. */
const watchingNetwork =
  (calls: unknown[][]): typeof watchMenu =>
  (_system, _address, onMenu) => {
    onMenu(
      Ok([
        MenuEntry.Item({
          enabled: true,
          icon: undefined,
          id: 1,
          image: undefined,
          label: "Open",
          mnemonic: undefined,
          submenu: undefined,
          toggle: undefined,
        }),
      ]),
    );
    return {
      aboutToShow: () => Promise.resolve(Ok("shown")),
      click: (id) => {
        calls.push(["menu.click", id]);
        return Promise.resolve(Ok("clicked"));
      },
      stop: () => undefined,
    };
  };

const DARK = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OFF = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const darkReader: InstalledExtension = {
  configured: ["fileAccess"],
  enabled: true,
  fileAccess: true,
  fromConfig: false,
  icon: ICON,
  id: DARK,
  name: "Dark Reader",
  optionsUrl: `chrome-extension://${DARK}/options.html`,
  siteAccess: "all_sites",
  sites: [],
  userScripts: undefined,
};

const switchedOff: InstalledExtension = {
  ...darkReader,
  enabled: false,
  id: OFF,
  name: "Switched Off",
};

const darkAction: Extension = {
  badgeColor: "#00000000",
  badgeText: "",
  enabled: true,
  icon: ICON,
  id: DARK,
  name: "Dark Reader",
  popup: `chrome-extension://${DARK}/popup.html`,
  profile: "default",
  title: "Dark Reader",
};

/** A desk that records each call the menu makes, by name and arguments. */
const recordingDomicile = (
  calls: unknown[][],
  refuse = false,
  changed: readonly string[] = [],
): Domicile =>
  ({
    browser: {
      changedExtensions: () => Promise.resolve(changed),
      open: (...args: unknown[]) => calls.push(["browser.open", ...args]),
      resetExtension: (...args: unknown[]) => {
        calls.push(["browser.resetExtension", ...args]);
        return Promise.resolve();
      },
      setExtensionEnabled: (...args: unknown[]) => {
        calls.push(["browser.setExtensionEnabled", ...args]);
        return refuse
          ? Promise.reject(new DOMException("still loading", "OperationError"))
          : Promise.resolve();
      },
    },
    extensions: {
      activate: (...args: unknown[]) =>
        calls.push(["extensions.activate", ...args]),
      configure: (...args: unknown[]) => {
        calls.push(["extensions.configure", ...args]);
        return Promise.resolve();
      },
      menu: (id: string) =>
        Promise.resolve(
          appMenu(
            JSON.stringify([
              {
                checked: false,
                enabled: true,
                id: 4,
                label: `Read ${id}`,
                type: "normal",
                visible: true,
              },
            ]),
          ),
        ),
      runMenuItem: (...args: unknown[]) =>
        calls.push(["extensions.runMenuItem", ...args]),
      uninstall: (...args: unknown[]) => {
        calls.push(["extensions.uninstall", ...args]);
        return Promise.resolve();
      },
    },
    session: new FakeDesktop().domicile.session,
    tray: {
      activate: (...args: unknown[]) => calls.push(["tray.activate", ...args]),
    },
  }) as unknown as Domicile;

/** The default profile, with Dark Reader on and Switched Off off. */
const home: BrowserProfile = {
  color: "#06b6d4",
  configSites: [],
  enabledExtensions: [DARK],
  extensions: [DARK, OFF],
  id: "default",
  isDefault: true,
  isDefaultPrivate: false,
  isPrivate: false,
  lockedExtensions: [],
  name: "Default",
  pinnedSites: [],
};

/** A Work profile with Dark Reader off and Switched Off on by its config. */
const work: BrowserProfile = {
  color: "#d97706",
  configSites: [],
  enabledExtensions: [OFF],
  extensions: [DARK, OFF],
  id: "work",
  isDefault: false,
  isDefaultPrivate: false,
  isPrivate: false,
  lockedExtensions: [OFF],
  name: "Work",
  pinnedSites: [],
};

type Options = {
  calls?: unknown[][];
  /** The extensions a temporary change switches apart from the config. */
  changed?: readonly string[];
  extensions?: readonly Extension[];
  installed?: readonly InstalledExtension[];
  items?: readonly TrayItem[];
  /** The tray's order of icon keys. */
  order?: readonly string[];
  /** `null` for none: the engine has not listed profiles. */
  profile?: BrowserProfile | null;
  refuse?: boolean;
  unpinned?: ReadonlySet<string>;
};

const renderMenu = ({
  calls = [],
  changed = [],
  extensions = [darkAction],
  installed = [darkReader, switchedOff],
  order = [],
  profile = home,
  items = [sync, network],
  refuse = false,
  unpinned = new Set(),
}: Options = {}) =>
  render(
    <TrayIconsMenu
      domicile={recordingDomicile(calls, refuse, changed)}
      extensions={extensions}
      icons={() => Promise.resolve(Ok(() => Promise.resolve(Ok(None()))))}
      installed={installed}
      items={items}
      onActivate={(id) => calls.push(["onActivate", id])}
      onOpen={(popup) => calls.push(["onOpen", popup])}
      onPin={(key) => calls.push(["onPin", key])}
      onSettings={() => calls.push(["onSettings"])}
      onUnpin={(key) => calls.push(["onUnpin", key])}
      order={order}
      profile={profile ?? undefined}
      unpinned={unpinned}
      watch={watchingNetwork(calls)}
    />,
  );

const openMenu = async () => {
  await userEvent.click(screen.getByRole("button", { name: "All tray icons" }));
  return screen.findByRole("heading", { name: "Tray icons" });
};

/** Opens the folded list of switched-off extensions. */
const showOff = async (count = 1) => {
  await userEvent.click(
    screen.getByRole("button", { name: `${String(count)} turned off` }),
  );
};

/** Chooses `item` in extension `name`'s ⋯ menu. */
const choose = async (name: string, item: string) => {
  await userEvent.click(
    screen.getByRole("button", { name: `More for ${name}` }),
  );
  const menu = await screen.findByRole("menu", { name: `More for ${name}` });
  await userEvent.click(within(menu).getByRole("menuitem", { name: item }));
};

describe(TrayIconsMenu, () => {
  it("groups icons by where they are: in the tray, hidden, or off", async () => {
    renderMenu({ unpinned: new Set([statusNotifierKey("network")]) });
    await openMenu();

    const tray = screen.getByRole("region", { name: "In the tray" });
    expect(
      within(tray).getByRole("button", { name: "Syncthing" }),
    ).toBeVisible();
    expect(
      within(tray).getByRole("button", { name: "Dark Reader" }),
    ).toBeVisible();
    const hidden = screen.getByRole("region", { name: "Hidden" });
    expect(
      within(hidden).getByRole("button", { name: "Network" }),
    ).toBeVisible();
    expect(screen.queryByText("Switched Off")).not.toBeInTheDocument();
    await showOff();
    expect(screen.getByText("Switched Off")).toBeVisible();
  });

  it("lists the tray's icons in the tray's order", async () => {
    renderMenu({
      order: [extensionKey(DARK), statusNotifierKey("network")],
    });
    await openMenu();

    const tray = screen.getByRole("region", { name: "In the tray" });
    expect(
      within(tray)
        .getAllByRole("button", {
          name: /^(?:Dark Reader|Network|Syncthing)$/u,
        })
        .map((button) => button.textContent),
    ).toStrictEqual(["Dark Reader", "Network", "Syncthing"]);
  });

  it("leaves out a group with nothing in it", async () => {
    renderMenu({ installed: [darkReader] });
    await openMenu();

    expect(
      screen.queryByRole("region", { name: "Hidden" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /turned off/u }),
    ).not.toBeInTheDocument();
  });

  it("names the profile its extensions are switched in", async () => {
    renderMenu({ profile: work });
    await openMenu();

    expect(screen.getByText("Work")).toBeVisible();
  });

  it("pins and unpins icons, but not a switched-off extension", async () => {
    const calls: unknown[][] = [];
    renderMenu({ calls, unpinned: new Set(["status-notifier:syncthing"]) });
    await openMenu();

    await userEvent.click(
      screen.getByRole("button", { name: "Pin Syncthing" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Unpin Dark Reader" }),
    );

    expect(calls).toStrictEqual([
      ["onPin", "status-notifier:syncthing"],
      ["onUnpin", `extension:${DARK}`],
    ]);
    await showOff();
    expect(
      screen.queryByRole("button", { name: /Pin Switched Off/u }),
    ).not.toBeInTheDocument();
  });

  it("clicks an app or extension from its row, as its icon would", async () => {
    const calls: unknown[][] = [];
    renderMenu({ calls });
    await openMenu();
    await userEvent.click(screen.getByRole("button", { name: "Syncthing" }));
    await openMenu();
    await userEvent.click(screen.getByRole("button", { name: "Dark Reader" }));

    expect(calls).toStrictEqual([
      ["tray.activate", "syncthing", "primary"],
      ["onActivate", DARK],
      ["extensions.activate", DARK],
      ["onOpen", { id: DARK, popup: darkAction.popup, profile: "default" }],
    ]);
  });

  it("opens the menu of an app that is only a menu, and stays open under it", async () => {
    const calls: unknown[][] = [];
    renderMenu({ calls, items: [{ ...network, itemIsMenu: true }] });
    await openMenu();

    await userEvent.click(screen.getByRole("button", { name: "Network" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Open" }),
    );

    expect(calls).toStrictEqual([["menu.click", 1]]);
  });

  it("sends an app's right click anywhere on its row, as its icon would", async () => {
    const calls: unknown[][] = [];
    renderMenu({ calls });
    await openMenu();

    await userEvent.pointer({
      keys: "[MouseRight]",
      target: screen.getByRole("button", { name: "Syncthing" }),
    });

    expect(calls).toStrictEqual([["tray.activate", "syncthing", "context"]]);
  });

  it("opens an app's own menu from its row, and clicks the entry chosen", async () => {
    const calls: unknown[][] = [];
    renderMenu({ calls });
    await openMenu();

    fireEvent.contextMenu(screen.getByRole("button", { name: "Network" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Open" }),
    );

    expect(calls).toStrictEqual([["menu.click", 1]]);
  });

  it("opens an extension's own menu from its row, and runs the entry chosen", async () => {
    const calls: unknown[][] = [];
    renderMenu({ calls });
    await openMenu();

    fireEvent.contextMenu(screen.getByRole("button", { name: "Dark Reader" }));
    await userEvent.click(
      await screen.findByRole("menuitem", { name: `Read ${DARK}` }),
    );

    expect(calls).toStrictEqual([["extensions.runMenuItem", 4]]);
  });

  it("turns an extension off from its ⋯ menu", async () => {
    const calls: unknown[][] = [];
    renderMenu({ calls });
    await openMenu();

    await choose("Dark Reader", "Turn off");

    expect(calls).toStrictEqual([
      ["browser.setExtensionEnabled", "default", DARK, false],
    ]);
  });

  it("turns a switched-off extension on from its ⋯ menu", async () => {
    const calls: unknown[][] = [];
    renderMenu({ calls });
    await openMenu();
    await showOff();

    await choose("Switched Off", "Turn on");

    expect(calls).toStrictEqual([
      ["browser.setExtensionEnabled", "default", OFF, true],
    ]);
  });

  it("can't turn an extension off before the engine lists profiles", async () => {
    renderMenu({ profile: null });
    await openMenu();
    await userEvent.click(
      screen.getByRole("button", { name: "More for Dark Reader" }),
    );
    const menu = await screen.findByRole("menu", {
      name: "More for Dark Reader",
    });

    expect(
      within(menu).getByRole("menuitem", { name: "Turn off" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("turns the extensions of the last focused page's profile", async () => {
    const calls: unknown[][] = [];
    renderMenu({ calls, profile: work });
    await openMenu();

    expect(
      within(screen.getByRole("region", { name: "In the tray" })).getByText(
        "Switched Off",
      ),
    ).toBeVisible();
    await choose("Switched Off", "Turn off");
    await showOff();
    await choose("Dark Reader", "Turn on");

    expect(calls).toStrictEqual([
      ["browser.setExtensionEnabled", "work", OFF, false],
      ["browser.setExtensionEnabled", "work", DARK, true],
    ]);
  });

  it("says which extensions differ from the config, and puts one back", async () => {
    const calls: unknown[][] = [];
    renderMenu({ calls, changed: [OFF], profile: work });
    await openMenu();

    expect(await screen.findByText("Changed from your config")).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Reset Switched Off" }),
    );

    expect(calls).toStrictEqual([["browser.resetExtension", "work", OFF]]);
  });

  it("says when the engine refuses a change", async () => {
    renderMenu({ refuse: true });
    await openMenu();

    await choose("Dark Reader", "Turn off");

    expect(
      await screen.findByText("Couldn't switch Dark Reader off in Default"),
    ).toBeVisible();
  });

  it("forgets a refused change once it closes", async () => {
    renderMenu({ refuse: true });
    await openMenu();
    await choose("Dark Reader", "Turn off");
    await screen.findByText("Couldn't switch Dark Reader off in Default");

    await userEvent.keyboard("{Escape}");
    await openMenu();

    expect(
      screen.queryByText("Couldn't switch Dark Reader off in Default"),
    ).not.toBeInTheDocument();
  });

  it("opens Settings from its footer", async () => {
    const calls: unknown[][] = [];
    renderMenu({ calls });
    await openMenu();

    await userEvent.click(screen.getByRole("button", { name: "Settings" }));

    expect(calls).toStrictEqual([["onSettings"]]);
  });

  describe("an extension's ⋯ menu", () => {
    const more = async (calls: unknown[][]) => {
      renderMenu({ calls });
      await openMenu();
      await userEvent.click(
        screen.getByRole("button", { name: "More for Dark Reader" }),
      );
      return screen.findByRole("menu", { name: "More for Dark Reader" });
    };

    it("opens its options page in a browser window", async () => {
      const calls: unknown[][] = [];
      const menu = await more(calls);

      await userEvent.click(
        within(menu).getByRole("menuitem", { name: "Options" }),
      );

      expect(calls).toStrictEqual([["browser.open", darkReader.optionsUrl]]);
    });

    it("changes a setting", async () => {
      const calls: unknown[][] = [];
      renderMenu({
        calls,
        installed: [{ ...darkReader, configured: [] }, switchedOff],
      });
      await openMenu();
      await userEvent.click(
        screen.getByRole("button", { name: "More for Dark Reader" }),
      );
      const menu = await screen.findByRole("menu", {
        name: "More for Dark Reader",
      });

      await userEvent.click(
        within(menu).getByRole("menuitemcheckbox", {
          name: "Allow on local files",
        }),
      );

      expect(calls).toStrictEqual([
        ["extensions.configure", DARK, { fileAccess: false }],
      ]);
    });

    it("locks what the config sets, and says so", async () => {
      const menu = await more([]);

      const local = within(menu).getByRole("menuitemcheckbox", {
        name: /Allow on local files/u,
      });
      expect(local).toHaveAttribute("aria-disabled", "true");
      expect(local).toHaveAttribute("title", "Set in your config");
    });

    it("asks before uninstalling", async () => {
      const calls: unknown[][] = [];
      const menu = await more(calls);

      await userEvent.click(
        within(menu).getByRole("menuitem", { name: "Uninstall…" }),
      );
      expect(calls).toStrictEqual([]);
      await userEvent.click(
        await screen.findByRole("button", { name: "Uninstall" }),
      );

      expect(calls).toStrictEqual([["extensions.uninstall", DARK]]);
    });
  });
});
