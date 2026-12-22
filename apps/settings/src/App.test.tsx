import { describe, expect, it, setDefaultTimeout } from "bun:test";
import type { Options } from "@domicile-desktop/sdk/options";
import { defineOptions, option } from "@domicile-desktop/sdk/options";
import { loadEmittedStylesheet } from "@domicile-desktop/test-support/emitted-stylesheet";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { App } from "./App";
import { hostExtensions } from "./extensions";
import type { FakeHostState } from "./fake-host";
import { fakeHost } from "./fake-host";
import type {
  BrowserProfiles,
  InstalledExtension,
  KnownAgents,
  Monitor,
  SettingsFiles,
  SitePrivacy,
  WebAgents,
} from "./host";
import { PAGES, pageName } from "./pages";
import { SETTINGS } from "./search";

const CONFIG_PATH = "/home/me/.config/domicile/domicile.json";
const SHELL_PATH = "/home/me/.config/domicile/shell.ts";
const UBLOCK = "ddkjiahejlhfcafbddmgiahcphecmpfh";
/** The time the app reads as now, so "Last used today" can't cross midnight. */
const NOW = Date.parse("2026-11-27T12:00:00Z");

// Each test drives the whole app through user-event. CI runs every turbo task
// at once, and under that load the first test, which pays the warm-up, and the
// Select tests pass bun's 5s default.
setDefaultTimeout(15_000);

const files = (
  config: Record<string, unknown>,
  writable = true,
  options: Options | undefined = undefined,
): SettingsFiles => ({
  config: {
    path: CONFIG_PATH,
    text: JSON.stringify(config),
    writable,
  },
  evaluated: undefined,
  options: options === undefined ? undefined : JSON.stringify(options),
  shell: {
    path: SHELL_PATH,
    text: "export const Shell = runManganese();\n",
    writable,
  },
});

const SITES = {
  defaults: {
    "automatic-downloads": "ask",
    camera: "ask",
    clipboard: "ask",
    "idle-detection": "ask",
    "local-fonts": "ask",
    location: "ask",
    microphone: "ask",
    midi: "ask",
    notifications: "allow",
    "window-management": "ask",
  },
  sites: [
    { origin: "https://meet.example", permission: "camera", setting: "allow" },
    {
      origin: "https://meet.example",
      permission: "microphone",
      setting: "allow",
    },
    {
      origin: "https://maps.example",
      permission: "location",
      setting: "block",
    },
    {
      origin: `chrome-extension://${UBLOCK}`,
      permission: "notifications",
      setting: "block",
    },
  ],
} as const satisfies FakeHostState["sites"];

const MEDIA = {
  cameras: [
    { id: "/dev/video0", name: "Integrated Camera" },
    { id: "/dev/video2", name: "USB Camera" },
  ],
  microphones: [{ id: "default", name: "Default" }],
} as const satisfies FakeHostState["media"];

const SITE_DATA = [
  { bytes: 2048, cookies: 0, host: "notes.example" },
  { bytes: 4_800_000_000, cookies: 3, host: "mail.example" },
] as const satisfies FakeHostState["siteData"];

const INSTALLED: InstalledExtension[] = [
  {
    description: "An efficient content blocker.",
    enabled: true,
    icon: undefined,
    id: UBLOCK,
    name: "uBlock Origin Lite",
    optionsUrl: `chrome-extension://${UBLOCK}/dashboard.html`,
    settings: { file_access: false, site_access: "all_sites" },
    version: "2025.1",
  },
];

/** uBlock's row on the Extensions page. */
const ublock = async () =>
  within(await screen.findByRole("group", { name: "uBlock Origin Lite" }));

/** The app over a fake host with `config`, opened on `page`. */
const renderApp = async (
  page: string,
  {
    agents,
    chosen = "/home/me/src/my-extension",
    config = {},
    configExtensions = [],
    monitors,
    options,
    profiles,
    refuse,
    sitePrivacy,
    webAgents,
    writable = true,
  }: {
    /** The sites with their own ad blocking; none by default. */
    sitePrivacy?: SitePrivacy[];
    /** Agents on the web; none by default. */
    webAgents?: WebAgents;
    /** The agents in now and remembered; none by default. */
    agents?: KnownAgents;
    /** The browser profiles the engine runs. */
    profiles?: BrowserProfiles;
    /** The folder the picker returns; `null` for a canceled picker. */
    chosen?: string | null;
    config?: Record<string, unknown>;
    configExtensions?: string[];
    /** The lit monitors; none by default. */
    monitors?: Monitor[];
    /** What the shell declares; none by default. */
    options?: Options;
    refuse?: string;
    writable?: boolean;
  } = {},
) => {
  const host = fakeHost({
    agents: structuredClone(agents),
    chosen: chosen ?? undefined,
    configExtensions,
    files: files(config, writable, options),
    installed: structuredClone(INSTALLED),
    media: structuredClone(MEDIA),
    monitors,
    profiles: structuredClone(profiles),
    refuse,
    siteData: structuredClone(SITE_DATA),
    sitePrivacy: structuredClone(sitePrivacy),
    sites: structuredClone(SITES),
    webAgents: structuredClone(webAgents),
  });
  const user = userEvent.setup();
  render(
    <App
      clock={() => NOW}
      extensions={hostExtensions(host.host)}
      host={host.host}
    />,
  );
  const under = PARENTS[page];
  if (under !== undefined) {
    await user.click(await screen.findByRole("button", { name: under }));
  }
  await user.click(await screen.findByRole("button", { name: page }));
  await screen.findByRole("heading", { level: 1, name: page });
  return { host, user };
};

/** The page each page not in the sidebar opens from. */
const PARENTS: Readonly<Record<string, string>> = {
  "Desktop options": "Appearance",
  "Site data": "Privacy",
  "Site permissions": "Privacy",
};

/** The config the app last wrote. */
const written = (writes: { file: string; text: string }[]) => {
  const last = writes.at(-1);
  expect(last?.file).toBe("config");
  return JSON.parse(last?.text ?? "");
};

/** The config's profiles, as the Profiles page tests start them. */
const BROWSER = {
  default_private_profile: "private",
  default_profile: "personal",
  profiles: {
    personal: { color: "#0d9488", name: "Personal" },
    private: { color: "#a78bfa", name: "Private", private: true },
    work: { color: "#d97706", extensions: [UBLOCK], name: "Work" },
  },
  sites: { "*.acme.com": "work" },
};

/** What the engine runs for {@link BROWSER}, with a site the user pinned. */
const PROFILES: BrowserProfiles = {
  defaultPrivateProfile: "private",
  defaultProfile: "personal",
  profiles: [
    {
      color: "#0d9488",
      extensions: [{ enabled: false, id: UBLOCK, locked: false }],
      id: "personal",
      name: "Personal",
      private: false,
    },
    {
      color: "#d97706",
      extensions: [{ enabled: true, id: UBLOCK, locked: true }],
      id: "work",
      name: "Work",
      private: false,
    },
    {
      color: "#a78bfa",
      extensions: [{ enabled: false, id: UBLOCK, locked: false }],
      id: "private",
      name: "Private",
      private: true,
    },
  ],
  sites: [
    { pinned: false, profile: "work", site: "*.acme.com" },
    { pinned: true, profile: "work", site: "github.com/acme" },
  ],
};

/** A profile's card on the Profiles page. */
const profileCard = async (name: string) =>
  within(await screen.findByRole("region", { name }));

const choose = async (
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  option: string,
) => {
  await user.click(screen.getByRole("combobox", { name }));
  await user.click(await screen.findByRole("option", { name: option }));
};

describe(App, () => {
  describe("its address", () => {
    const opened = (hash: string) => {
      location.hash = hash;
      const host = fakeHost({
        chosen: undefined,
        configExtensions: [],
        files: files({}),
        installed: structuredClone(INSTALLED),
        media: structuredClone(MEDIA),
        siteData: structuredClone(SITE_DATA),
        sites: structuredClone(SITES),
      });
      render(<App extensions={hostExtensions(host.host)} host={host.host} />);
    };

    it("opens on the page it names, as domicile-settings privacy does", async () => {
      opened("#privacy");
      try {
        expect(
          await screen.findByRole("heading", { level: 1, name: "Privacy" }),
        ).toBeDefined();
      } finally {
        location.hash = "";
      }
    });

    it("opens on the first page when it names none Settings has", async () => {
      opened("#nowhere");
      try {
        expect(
          await screen.findByRole("heading", { level: 1, name: "Appearance" }),
        ).toBeDefined();
      } finally {
        location.hash = "";
      }
    });

    it("turns to the page a new address names", async () => {
      opened("");
      await screen.findByRole("heading", { level: 1, name: "Appearance" });
      location.hash = "#site-data";
      act(() => {
        dispatchEvent(new HashChangeEvent("hashchange"));
      });
      try {
        expect(
          await screen.findByRole("heading", { level: 1, name: "Site data" }),
        ).toBeDefined();
      } finally {
        location.hash = "";
      }
    });
  });

  describe("the sidebar", () => {
    it("lists the desktop's pages, the browser's, then the rest", async () => {
      await renderApp("Appearance");
      const lists = within(
        screen.getByRole("navigation", { name: "Settings" }),
      ).getAllByRole("list");
      expect(
        lists.map((list) =>
          within(list)
            .getAllByRole("button")
            .map((button) => button.textContent),
        ),
      ).toEqual([
        ["Appearance", "Displays", "Keyboard", "Power & lock", "Apps"],
        ["Profiles", "Privacy", "Extensions"],
        ["Agents", "Advanced"],
      ]);
    });

    it("marks Privacy while a page it opens is shown, and goes back to it", async () => {
      const { user } = await renderApp("Site data");
      expect(screen.getByRole("button", { name: "Privacy" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await user.click(screen.getByRole("button", { name: "Back" }));
      expect(
        await screen.findByRole("heading", { level: 1, name: "Privacy" }),
      ).toBeVisible();
    });

    it("keeps focus as a page opens another, and gives it back", async () => {
      const { user } = await renderApp("Privacy");
      screen.getByRole("button", { name: "Site data" }).focus();
      await user.keyboard("{Enter}");
      expect(
        screen.getByRole("heading", { level: 1, name: "Site data" }),
      ).toHaveFocus();
      screen.getByRole("button", { name: "Back" }).focus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("button", { name: "Site data" })).toHaveFocus();
    });

    it("lets the keyboard out of the code editor after Escape", async () => {
      const { user } = await renderApp("Advanced");
      const editor = await screen.findByRole("textbox", { name: /config/u });
      editor.focus();
      await user.keyboard("{Tab}");
      expect(editor).toHaveFocus();
      await user.keyboard("{Escape}{Shift>}{Tab}{/Shift}");
      expect(editor).not.toHaveFocus();
    });
  });

  describe("search", () => {
    const search = async (
      text: string,
      options?: Parameters<typeof renderApp>[1],
    ) => {
      const rendered = await renderApp("Agents", options);
      await rendered.user.keyboard("/");
      await rendered.user.keyboard(text);
      return rendered;
    };

    it("opens a setting on its page and marks its row", async () => {
      const { user } = await search("caps lock blank");
      expect(
        screen.getByText(/No setting matches/u).closest("[role=status]"),
      ).toBeVisible();
      await user.clear(
        screen.getByRole("searchbox", { name: "Search settings" }),
      );
      await user.keyboard("screens off");
      expect(screen.getByText("1 match")).toBeVisible();
      await user.click(
        screen.getByRole("button", { name: /Blank the screens after/u }),
      );
      expect(
        await screen.findByRole("heading", { level: 1, name: "Power & lock" }),
      ).toBeVisible();
      expect(
        screen.getByText("Blank the screens after").closest("[data-found]"),
      ).not.toBeNull();
      expect(document.querySelectorAll("[data-found]")).toHaveLength(1);
      expect(
        screen.getByRole("searchbox", { name: "Search settings" }),
      ).toHaveValue("");
    });

    it("finds a page by its name", async () => {
      const { user } = await search("site data");
      await user.click(
        within(screen.getByRole("main")).getByRole("button", {
          name: /^Site data/u,
        }),
      );
      expect(
        await screen.findByRole("heading", { level: 1, name: "Site data" }),
      ).toBeVisible();
    });

    it("finds an option the shell declares", async () => {
      const { user } = await search("seconds", {
        options: defineOptions({
          clock: { seconds: option.toggle("Show seconds", true) },
        }),
      });
      await user.click(screen.getByRole("button", { name: /Show seconds/u }));
      expect(
        await screen.findByRole("switch", { name: "Show seconds" }),
      ).toBeVisible();
    });

    it("clears on Escape, going back to the page", async () => {
      const { user } = await search("contrast");
      await user.keyboard("{Escape}");
      expect(
        screen.getByRole("heading", { level: 1, name: "Agents" }),
      ).toBeVisible();
    });

    it("lists only settings that are on their pages", async () => {
      await renderApp("Appearance");
      const missing: string[] = [];
      for (const { page, title } of SETTINGS) {
        location.hash = `#${pageName(page)}`;
        act(() => {
          dispatchEvent(new HashChangeEvent("hashchange"));
        });
        await screen.findByRole("heading", {
          level: 1,
          name: PAGES[page].title,
        });
        await waitFor(() => {
          expect(
            document.querySelector("main [data-row], main h2"),
          ).not.toBeNull();
        });
        if (screen.queryAllByText(title).length === 0) {
          missing.push(title);
        }
      }
      location.hash = "";
      expect(missing).toEqual([]);
    });
  });

  describe("the config", () => {
    it("writes a choice as soon as it is made, keeping the rest", async () => {
      const { host, user } = await renderApp("Appearance", {
        config: { idle: { blank_after_seconds: 60 }, shell: "./shell.ts" },
      });
      await choose(user, "Theme", "Light");
      await waitFor(() => {
        expect(written(host.writes)).toEqual({
          idle: { blank_after_seconds: 60 },
          shell: "./shell.ts",
          theme: { mode: "light" },
        });
      });
    });

    it("changes a read-only config's settings until the desktop restarts", async () => {
      const { host, user } = await renderApp("Appearance", {
        config: { theme: { mode: "light" } },
        writable: false,
      });
      expect(screen.getByRole("status")).toHaveTextContent(
        "Your config file can't be changed here, so changes you make last until the desktop restarts or your config changes them.",
      );
      await choose(user, "Theme", "Dark");
      await waitFor(() => {
        expect(host.state.overrides).toEqual([
          { path: ["theme", "mode"], value: null, written: "light" },
        ]);
      });
      expect(host.writes).toEqual([]);
      expect(screen.getByRole("combobox", { name: "Theme" })).toHaveTextContent(
        "Dark",
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        "1 setting differs from your config until the desktop restarts or your config changes it.",
      );
      expect(screen.getByText("Changed from your config")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Reset Theme" }));
      await waitFor(() => {
        expect(
          screen.getByRole("combobox", { name: "Theme" }),
        ).toHaveTextContent("Light");
      });
      expect(host.state.overrides).toEqual([]);
    });

    it("shows a change the shell made over a writable config, and writes over it", async () => {
      const { host, user } = await renderApp("Appearance", {
        config: { theme: { mode: "light" } },
      });
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      host.state.overrides = [
        { path: ["theme", "mode"], value: "dark", written: "light" },
      ];
      host.change();
      expect(
        await screen.findByText("Changed from your config"),
      ).toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "Theme" })).toHaveTextContent(
        "Dark",
      );
      await choose(user, "Theme", "Light");
      await waitFor(() => {
        expect(host.state.overrides).toEqual([]);
      });
      expect(written(host.writes)).toEqual({ theme: { mode: "light" } });
    });

    it("resets every change on the page at once", async () => {
      const { host, user } = await renderApp("Appearance", {
        writable: false,
      });
      host.state.overrides = [
        { path: ["theme", "mode"], value: "light", written: "dark" },
        { path: ["theme", "contrast"], value: "high", written: null },
        { path: ["idle", "blank_after_seconds"], value: 60, written: null },
      ];
      host.change();
      await user.click(
        await screen.findByRole("button", { name: "Reset all" }),
      );
      await waitFor(() => {
        expect(host.state.overrides).toEqual([
          { path: ["idle", "blank_after_seconds"], value: 60, written: null },
        ]);
      });
    });

    it("says why the desktop refused a change", async () => {
      const { user } = await renderApp("Appearance", {
        refuse: "the compositor would refuse this: theme.mode",
      });
      await choose(user, "Theme", "Light");
      expect(
        await screen.findByText("the compositor would refuse this: theme.mode"),
      ).toBeInTheDocument();
    });

    it("shows an edit made elsewhere", async () => {
      const { host } = await renderApp("Appearance");
      host.state.files = files({ theme: { mode: "light" } });
      host.change();
      await waitFor(() => {
        expect(
          screen.getByRole("combobox", { name: "Theme" }),
        ).toHaveTextContent("Light");
      });
    });
  });

  describe("pages", () => {
    it("sets the keyboard layout when the field is left", async () => {
      const { host, user } = await renderApp("Keyboard");
      const layout = screen.getByRole("textbox", { name: "Layout" });
      await user.clear(layout);
      await user.type(layout, "de");
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes).input.keyboard.xkb_layout).toBe("de");
      });
    });

    it("adds an xkb option", async () => {
      const { host, user } = await renderApp("Keyboard");
      await user.type(
        screen.getByRole("textbox", { name: "Add an option" }),
        "caps:escape",
      );
      await user.click(screen.getByRole("button", { name: "Add option" }));
      await waitFor(() => {
        expect(written(host.writes).input.keyboard.xkb_options).toEqual([
          "caps:escape",
        ]);
      });
    });

    describe("keymaps", () => {
      /** A keyboard that switches between dvp and us. */
      const TWO = {
        input: {
          keyboard: {
            keymaps: [{ name: "dvp", xkb_variant: "dvp" }, { name: "us" }],
          },
        },
      };

      it("adds a keymap to switch to, keeping the keyboard's as the first", async () => {
        const { host, user } = await renderApp("Keyboard", {
          config: { input: { keyboard: { xkb_variant: "dvp" } } },
        });
        await user.type(
          screen.getByRole("textbox", { name: "New keymap name" }),
          "us",
        );
        await user.click(screen.getByRole("button", { name: "Add keymap" }));
        await waitFor(() => {
          expect(written(host.writes).input.keyboard).toEqual(
            TWO.input.keyboard,
          );
        });
      });

      it("refuses a keymap name the keyboard already has", async () => {
        const { host, user } = await renderApp("Keyboard", { config: TWO });
        await user.type(
          screen.getByRole("textbox", { name: "New keymap name" }),
          "us",
        );
        await user.click(screen.getByRole("button", { name: "Add keymap" }));
        expect(
          await screen.findByText("A keymap is already named us"),
        ).toBeVisible();
        expect(host.writes).toEqual([]);
      });

      it("sets a keymap's layout", async () => {
        const { host, user } = await renderApp("Keyboard", { config: TWO });
        const layout = screen.getByRole("textbox", { name: "us layout" });
        await user.clear(layout);
        await user.type(layout, "de");
        await user.tab();
        await waitFor(() => {
          expect(written(host.writes).input.keyboard.keymaps[1]).toEqual({
            name: "us",
            xkb_layout: "de",
          });
        });
      });

      it("renames a keymap", async () => {
        const { host, user } = await renderApp("Keyboard", { config: TWO });
        const name = screen.getByRole("textbox", { name: "us name" });
        await user.clear(name);
        await user.type(name, "qwerty");
        await user.tab();
        await waitFor(() => {
          expect(written(host.writes).input.keyboard.keymaps[1]).toEqual({
            name: "qwerty",
          });
        });
      });

      it("moves a keymap first, which makes it the one the desktop starts on", async () => {
        const { host, user } = await renderApp("Keyboard", { config: TWO });
        await user.click(screen.getByRole("button", { name: "Move us up" }));
        await waitFor(() => {
          expect(written(host.writes).input.keyboard.keymaps).toEqual([
            { name: "us" },
            { name: "dvp", xkb_variant: "dvp" },
          ]);
        });
      });

      it("removes one of several keymaps from a read-only config", async () => {
        const keymaps = [
          { name: "dvp", xkb_variant: "dvp" },
          { name: "us" },
          { name: "de", xkb_layout: "de" },
        ];
        const { host, user } = await renderApp("Keyboard", {
          config: { input: { keyboard: { keymaps } } },
          writable: false,
        });
        await user.click(screen.getByRole("button", { name: "Remove us" }));
        await waitFor(() => {
          expect(host.state.overrides).toEqual([
            {
              path: ["input", "keyboard", "keymaps"],
              value: [keymaps[0], keymaps[2]],
              written: keymaps,
            },
          ]);
        });
      });

      it("goes back to one keyboard when one keymap is left", async () => {
        const { host, user } = await renderApp("Keyboard", { config: TWO });
        await user.click(screen.getByRole("button", { name: "Remove us" }));
        await waitFor(() => {
          expect(written(host.writes).input.keyboard).toEqual({
            xkb_variant: "dvp",
          });
        });
      });
    });

    it("blanks the screens after a time, and never once it is cleared", async () => {
      const { host, user } = await renderApp("Power & lock", {
        config: { idle: { blank_after_seconds: 300 } },
      });
      const after = screen.getByRole("textbox", {
        name: "Blank the screens after (seconds)",
      });
      await user.clear(after);
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes)).toEqual({});
      });
    });

    it("locks after a time of its own, and never once it is cleared", async () => {
      const { host, user } = await renderApp("Power & lock", {
        config: { idle: { blank_after_seconds: 300 } },
      });
      const after = screen.getByRole("textbox", {
        name: "Lock after (seconds)",
      });
      await user.type(after, "900");
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes).idle).toEqual({
          blank_after_seconds: 300,
          lock_after_seconds: 900,
        });
      });
      await user.clear(after);
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes).idle).toEqual({ blank_after_seconds: 300 });
      });
    });

    it("unlocks through another PAM service", async () => {
      const { host, user } = await renderApp("Power & lock");
      await user.type(
        screen.getByRole("textbox", { name: "PAM service" }),
        "login",
      );
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes).lock).toEqual({ pam_service: "login" });
      });
    });

    it("unlocks through domicile once the service is cleared", async () => {
      const { host, user } = await renderApp("Power & lock", {
        config: { lock: { pam_service: "login" } },
      });
      await user.clear(screen.getByRole("textbox", { name: "PAM service" }));
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes)).toEqual({});
      });
    });

    it("asks apps not to use the camera once it is switched off", async () => {
      const { host, user } = await renderApp("Apps");
      const camera = screen.getByRole("switch", { name: "Use the camera" });
      expect(camera).toBeChecked();
      await user.click(camera);
      await waitFor(() => {
        expect(written(host.writes)).toEqual({
          lockdown: { disable_camera: true },
        });
      });
    });

    it("says startup commands change only in a config Settings can't write", async () => {
      await renderApp("Apps", { writable: false });
      expect(
        screen.queryByRole("textbox", { name: "Add a command" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(/so they change only in your config/u),
      ).toBeVisible();
      expect(
        screen.getByRole("textbox", { name: "Add a pattern" }),
      ).toBeVisible();
    });

    it("stops asking sites not to sell your data in the default profile", async () => {
      const { host, user } = await renderApp("Privacy");
      const protections = await profileCard("Website protections");
      expect(
        screen.getByRole("combobox", { name: "Profile" }),
      ).toHaveTextContent("Default");
      await user.click(
        protections.getByRole("switch", {
          name: "Ask sites not to sell or share your data",
        }),
      );
      await waitFor(() => {
        const { profiles } = written(host.writes).browser;
        expect(profiles.default.protections).toEqual({
          global_privacy_control: false,
        });
        expect(profiles.private).toEqual({
          color: "#a78bfa",
          name: "Private",
          private: true,
        });
      });
    });

    it("keeps the tracking in links in the default profile", async () => {
      const { host, user } = await renderApp("Privacy");
      const protections = await profileCard("Website protections");
      await user.click(
        protections.getByRole("switch", { name: "Remove tracking from links" }),
      );
      await waitFor(() => {
        const { profiles } = written(host.writes).browser;
        expect(profiles.default.protections).toEqual({
          remove_tracking_from_links: false,
        });
      });
    });

    it("shows sites the device's true details in the default profile", async () => {
      const { host, user } = await renderApp("Privacy");
      const protections = await profileCard("Website protections");
      await user.click(
        protections.getByRole("switch", { name: "Hide your device's details" }),
      );
      await waitFor(() => {
        const { profiles } = written(host.writes).browser;
        expect(profiles.default.protections).toEqual({
          hide_device_details: false,
        });
      });
    });

    it("lets popups through in the default profile", async () => {
      const { host, user } = await renderApp("Privacy");
      const protections = await profileCard("Website protections");
      await user.click(
        protections.getByRole("switch", { name: "Block popups" }),
      );
      await waitFor(() => {
        const { profiles } = written(host.writes).browser;
        expect(profiles.default.protections).toEqual({
          block_popups: false,
        });
      });
    });

    it("blocks a site's own ads too in the default profile", async () => {
      const { host, user } = await renderApp("Privacy");
      await choose(user, "Block ads and trackers", "Strict");
      await waitFor(() => {
        const { profiles } = written(host.writes).browser;
        expect(profiles.default.protections).toEqual({
          block_ads_and_trackers: "strict",
        });
      });
    });

    it("shows a private profile on strict, and writes nothing to keep it there", async () => {
      const { host, user } = await renderApp("Privacy", {
        config: {
          browser: {
            ...BROWSER,
            profiles: {
              ...BROWSER.profiles,
              private: {
                ...BROWSER.profiles.private,
                protections: { block_ads_and_trackers: "off" },
              },
            },
          },
        },
      });
      await choose(user, "Profile", "Private");
      expect(
        screen.getByRole("combobox", { name: "Block ads and trackers" }),
      ).toHaveTextContent("Off");
      await choose(user, "Block ads and trackers", "Strict");
      await waitFor(() => {
        const { profiles } = written(host.writes).browser;
        expect(profiles.private).toEqual({
          ...BROWSER.profiles.private,
        });
      });
    });

    it("lists the sites whose protections the profile's windows changed", async () => {
      const { host, user } = await renderApp("Privacy", {
        config: { browser: BROWSER },
        sitePrivacy: [
          {
            block_ads_and_trackers: "off",
            profile: "personal",
            protections: {},
            site: "secure.chase.com",
          },
          {
            block_ads_and_trackers: "strict",
            profile: "personal",
            protections: {},
            site: "news.example",
          },
          {
            block_ads_and_trackers: undefined,
            profile: "personal",
            protections: {
              block_popups: false,
              hide_device_details: false,
              remove_tracking_from_links: true,
            },
            site: "zoom.us",
          },
          {
            block_ads_and_trackers: "off",
            profile: "work",
            protections: {},
            site: "espn.com",
          },
        ],
      });
      const sites = await profileCard("Sites you changed");
      expect(sites.getByText("Protections off")).toBeInTheDocument();
      expect(sites.getByText("Ads and trackers: Strict")).toBeInTheDocument();
      expect(
        sites.getByText(
          "Popups allowed · Device details not hidden · Tracking removed from links",
        ),
      ).toBeInTheDocument();
      expect(sites.queryByText("espn.com")).toBeNull();

      await user.click(
        sites.getByRole("button", {
          name: "Turn protections back on for secure.chase.com",
        }),
      );
      await user.click(sites.getByRole("button", { name: "Remove zoom.us" }));
      await waitFor(() => {
        expect(host.state.sitePrivacy).toEqual([
          {
            block_ads_and_trackers: "strict",
            profile: "personal",
            protections: {},
            site: "news.example",
          },
          {
            block_ads_and_trackers: "off",
            profile: "work",
            protections: {},
            site: "espn.com",
          },
        ]);
      });
      await choose(user, "Profile", "Work");
      expect(
        (await profileCard("Sites you changed")).getByText("espn.com"),
      ).toBeInTheDocument();
    });

    it("shows no sites card while no site has its own", async () => {
      await renderApp("Privacy");
      await profileCard("Website protections");
      expect(
        screen.queryByRole("region", { name: "Sites you changed" }),
      ).toBeNull();
    });

    it("changes the protections of the profile chosen, keeping the others", async () => {
      const { host, user } = await renderApp("Privacy", {
        config: { browser: BROWSER },
      });
      await choose(user, "Profile", "Work");
      await user.click(
        screen.getByRole("switch", { name: "Block cookies from other sites" }),
      );
      await waitFor(() => {
        const { profiles } = written(host.writes).browser;
        expect(profiles.work).toEqual({
          ...BROWSER.profiles.work,
          protections: { block_third_party_cookies: false },
        });
        expect(profiles.personal).toEqual(BROWSER.profiles.personal);
      });
    });

    it("lists what the file search leaves out, starting from the default", async () => {
      const { host, user } = await renderApp("Apps");
      await user.type(
        screen.getByRole("textbox", { name: "Add a pattern" }),
        "Downloads",
      );
      await user.click(screen.getByRole("button", { name: "Add pattern" }));
      await waitFor(() => {
        expect(written(host.writes).files.omit).toEqual(["**/.*", "Downloads"]);
      });
    });

    it("edits a startup command as one line", async () => {
      const { host, user } = await renderApp("Apps", {
        config: { startup: { commands: [["emacs", "--daemon"]] } },
      });
      const command = screen.getByRole("textbox", { name: "Command 1" });
      expect(command).toHaveValue("emacs --daemon");
      await user.clear(command);
      await user.type(command, `sh -c "sleep 1; mako"`);
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes).startup.commands).toEqual([
          ["sh", "-c", "sleep 1; mako"],
        ]);
      });
    });

    it("sets the scale of a display in a profile", async () => {
      const { host, user } = await renderApp("Displays", {
        config: {
          output: {
            profiles: [{ displays: [{ display: "drm-1" }], name: "laptop" }],
          },
        },
      });
      const scale = screen.getByRole("textbox", { name: "drm-1 scale" });
      await user.clear(scale);
      await user.type(scale, "1.5");
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes).output.profiles).toEqual([
          { displays: [{ display: "drm-1", scale: 1.5 }], name: "laptop" },
        ]);
      });
    });

    it("turns on HDR for a display in a profile", async () => {
      const { host, user } = await renderApp("Displays", {
        config: {
          output: {
            profiles: [{ displays: [{ display: "drm-1" }], name: "laptop" }],
          },
        },
      });
      expect(
        screen.queryByRole("textbox", { name: "drm-1 everyday brightness" }),
      ).toBeNull();
      await user.click(screen.getByRole("switch", { name: "drm-1 HDR" }));
      await waitFor(() => {
        expect(written(host.writes).output.profiles).toEqual([
          { displays: [{ display: "drm-1", hdr: true }], name: "laptop" },
        ]);
      });
    });

    it("says a plugged-in monitor that can't show HDR can't, in place of its switch", async () => {
      await renderApp("Displays", {
        config: {
          output: {
            profiles: [
              {
                displays: [
                  { display: "DEL DELL U3219Q 2ZLS413" },
                  { display: "drm-2" },
                  { display: "drm-3" },
                ],
                name: "desk",
              },
            ],
          },
        },
        monitors: [
          {
            hdr: "unsupported",
            names: [
              "drm-1",
              "DEL DELL U3219Q 2ZLS413",
              "Dell Inc. DELL U3219Q 2ZLS413",
            ],
          },
          { hdr: "off", names: ["drm-2"] },
        ],
      });
      await screen.findByText("Not supported");
      expect(screen.getAllByText("Not supported")).toHaveLength(1);
      expect(
        screen.queryByRole("switch", { name: "DEL DELL U3219Q 2ZLS413 HDR" }),
      ).toBeNull();
      // One that takes it, and one not plugged in, keep their switches.
      screen.getByRole("switch", { name: "drm-2 HDR" });
      screen.getByRole("switch", { name: "drm-3 HDR" });
    });

    it("sets how bright everyday content is on a display in HDR", async () => {
      const { host, user } = await renderApp("Displays", {
        config: {
          output: {
            profiles: [
              { displays: [{ display: "drm-1", hdr: true }], name: "laptop" },
            ],
          },
        },
      });
      const white = screen.getByRole("textbox", {
        name: "drm-1 everyday brightness",
      });
      expect(white).toHaveValue("203");
      await user.clear(white);
      await user.type(white, "250");
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes).output.profiles).toEqual([
          {
            displays: [{ display: "drm-1", hdr: true, sdr_white: 250 }],
            name: "laptop",
          },
        ]);
      });
    });

    it("writes a profile monitor's position at the origin", async () => {
      // A profile monitor with no position goes right of the others, so
      // `[0, 0]` has to be written out.
      const { host, user } = await renderApp("Displays", {
        config: {
          output: {
            profiles: [{ displays: [{ display: "drm-1" }], name: "laptop" }],
          },
        },
      });
      const x = screen.getByRole("textbox", { name: "drm-1 x" });
      expect(x).toHaveValue("");
      await user.type(x, "0");
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes).output.profiles).toEqual([
          {
            displays: [{ display: "drm-1", position: [0, 0] }],
            name: "laptop",
          },
        ]);
      });
    });

    it("leaves a cleared profile monitor for the desktop to place", async () => {
      const { host, user } = await renderApp("Displays", {
        config: {
          output: {
            profiles: [
              {
                displays: [{ display: "drm-1", position: [1920, 0] }],
                name: "laptop",
              },
            ],
          },
        },
      });
      await user.clear(screen.getByRole("textbox", { name: "drm-1 x" }));
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes).output.profiles).toEqual([
          { displays: [{ display: "drm-1" }], name: "laptop" },
        ]);
      });
    });

    describe("removing from a read-only config", () => {
      const LAPTOP = { displays: [{ display: "drm-1" }], name: "laptop" };
      const DESK = {
        displays: [{ display: "drm-2" }, { display: "drm-3", scale: 2 }],
        name: "desk",
      };
      const LEFT = { name: "left", size: [1920, 1080] };
      const RIGHT = { name: "right", size: [2560, 1440] };
      const output = { displays: [LEFT, RIGHT], profiles: [LAPTOP, DESK] };

      it.each([
        ["laptop", ["output", "profiles"], [DESK], output.profiles],
        [
          "drm-2",
          ["output", "profiles", 1, "displays"],
          [DESK.displays[1]],
          DESK.displays,
        ],
        ["left", ["output", "displays"], [RIGHT], output.displays],
      ])("sets the list without %s", async (name, path, value, written) => {
        const { host, user } = await renderApp("Displays", {
          config: { output },
          writable: false,
        });
        await user.click(
          screen.getByRole("button", { name: `Remove ${name}` }),
        );
        await waitFor(() => {
          expect(host.state.overrides).toEqual([{ path, value, written }]);
        });
      });
    });
  });

  describe("the shell's options", () => {
    const OPTIONS = defineOptions({
      clock: {
        format: option.choice("Clock format", ["24h", "12h"], "24h"),
        seconds: option.toggle("Show seconds", true),
      },
      wallpaper: {
        minutes: option.number("Minutes per photo", 1, { max: 60, min: 1 }),
      },
    });

    it("shows each option the shell declares and writes a change under shell_options", async () => {
      const { host, user } = await renderApp("Desktop options", {
        config: { shell_options: { wallpaper: { minutes: 5 } } },
        options: OPTIONS,
      });
      expect(
        screen.getByRole("textbox", { name: "Minutes per photo" }),
      ).toHaveValue("5");
      await choose(user, "Clock format", "12h");
      await waitFor(() => {
        expect(written(host.writes).shell_options).toEqual({
          clock: { format: "12h" },
          wallpaper: { minutes: 5 },
        });
      });
    });

    it("titles a group's card in words", async () => {
      await renderApp("Desktop options", {
        options: defineOptions({
          nightLight: { warmth: option.number("Warmth", 50) },
        }),
      });
      expect(screen.getByText("Night light")).toBeVisible();
    });

    it("removes an option set back to its default", async () => {
      const { host, user } = await renderApp("Desktop options", {
        config: { shell_options: { clock: { seconds: false } } },
        options: OPTIONS,
      });
      await user.click(screen.getByRole("switch", { name: "Show seconds" }));
      await waitFor(() => {
        expect(written(host.writes)).toEqual({});
      });
    });

    it("refuses a number outside the option's limits", async () => {
      const { host, user } = await renderApp("Desktop options", {
        options: OPTIONS,
      });
      const minutes = screen.getByRole("textbox", {
        name: "Minutes per photo",
      });
      await user.clear(minutes);
      await user.type(minutes, "90");
      await user.tab();
      expect(await screen.findByText("90 is above 60")).toBeVisible();
      expect(minutes).toHaveValue("1");
      expect(host.writes).toEqual([]);
    });

    it("shows a theme option as set in the config file", async () => {
      await renderApp("Desktop options", {
        options: defineOptions({ theme: option.theme("Theme") }),
      });
      expect(screen.getByText("Theme")).toBeVisible();
      expect(screen.getByText("Set in the config file")).toBeVisible();
    });

    it("says when the shell declares no options", async () => {
      await renderApp("Desktop options");
      expect(
        screen.getByText("This desktop has no options of its own."),
      ).toBeVisible();
    });
  });

  describe("extensions", () => {
    it("names the profiles an extension is on in", async () => {
      await renderApp("Extensions", { profiles: PROFILES });
      expect(
        within(
          (await ublock()).getByRole("list", {
            name: "uBlock Origin Lite is on in",
          }),
        )
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["Work"]);
    });

    it("says when an extension is on in no profile", async () => {
      const off = structuredClone(PROFILES);
      for (const profile of off.profiles) {
        for (const extension of profile.extensions) {
          extension.enabled = false;
        }
      }
      await renderApp("Extensions", { profiles: off });
      expect((await ublock()).getByText("Not on in any profile")).toBeVisible();
    });

    describe("laid out", () => {
      loadEmittedStylesheet(
        document,
        new URL("../styled-system/styles.css", import.meta.url),
      );

      it("spaces an extension's lines apart, with no rule between them", async () => {
        await renderApp("Extensions", { profiles: PROFILES });
        // The extension's lines, under its name.
        const body = (
          await screen.findByRole("group", { name: "uBlock Origin Lite" })
        ).lastElementChild;
        if (body === null) {
          throw new Error("uBlock Origin Lite has no lines");
        } else {
          const style = (element: Element) =>
            globalThis.getComputedStyle(element);
          expect(style(body).getPropertyValue("gap")).toBe("0.75rem");
          const lines = [...body.children];
          expect(lines).toHaveLength(4);
          for (const line of lines) {
            expect(style(line).getPropertyValue("border-block-start")).toBe("");
          }
        }
      });
    });

    it("opens the Profiles page to choose where an extension is on", async () => {
      const { user } = await renderApp("Extensions", { profiles: PROFILES });
      await user.click(
        (await ublock()).getByRole("button", { name: "Choose profiles" }),
      );
      expect(
        await screen.findByRole("heading", { level: 1, name: "Profiles" }),
      ).toBeVisible();
    });

    it("opens an extension's options", async () => {
      const { host, user } = await renderApp("Extensions");
      await user.click(
        (await ublock()).getByRole("button", { name: "Options" }),
      );
      expect(host.opened).toEqual([
        `chrome-extension://${UBLOCK}/dashboard.html`,
      ]);
    });

    it("uninstalls an extension the config installed", async () => {
      const { host, user } = await renderApp("Extensions", {
        config: { extensions: { web_store: [UBLOCK] } },
      });
      await user.click(
        (await ublock()).getByRole("button", { name: "Uninstall" }),
      );
      await waitFor(() => {
        expect(written(host.writes)).toEqual({});
      });
    });

    it("shows an extension's settings while it is off everywhere", async () => {
      const off = structuredClone(PROFILES);
      for (const profile of off.profiles) {
        for (const extension of profile.extensions) {
          extension.enabled = false;
        }
      }
      await renderApp("Extensions", { profiles: off });
      expect(
        (await ublock()).getByRole("switch", { name: "Allow on local files" }),
      ).toBeVisible();
    });

    it("shows only the settings an extension can use", async () => {
      await renderApp("Extensions");
      const row = await ublock();
      expect(
        row.getByRole("switch", { name: "Allow on local files" }),
      ).toBeVisible();
      expect(
        row.queryByRole("switch", { name: "Allow user scripts" }),
      ).not.toBeInTheDocument();
    });

    it("allows an extension on local files", async () => {
      const { host, user } = await renderApp("Extensions");
      await user.click(
        (await ublock()).getByRole("switch", {
          name: "Allow on local files",
        }),
      );
      await waitFor(() => {
        expect(host.configured).toEqual([
          { id: UBLOCK, settings: { file_access: true } },
        ]);
      });
      expect(host.writes).toEqual([]);
    });

    it("changes a setting the config sets in the config", async () => {
      const { host, user } = await renderApp("Extensions", {
        config: {
          extensions: { settings: { [UBLOCK]: { file_access: true } } },
        },
      });
      const allowed = (await ublock()).getByRole("switch", {
        name: "Allow on local files",
      });
      expect(allowed).toBeChecked();
      await user.click(allowed);
      await waitFor(() => {
        expect(written(host.writes)).toEqual({
          extensions: { settings: { [UBLOCK]: { file_access: false } } },
        });
      });
      expect(host.configured).toEqual([]);
    });

    it("leaves a setting a read-only config sets", async () => {
      await renderApp("Extensions", {
        config: {
          extensions: { settings: { [UBLOCK]: { file_access: true } } },
        },
        writable: false,
      });
      expect(
        (await ublock()).getByRole("switch", {
          name: "Allow on local files",
        }),
      ).toHaveAttribute("aria-disabled", "true");
    });

    it("runs an extension only on the sites added to it", async () => {
      const { host, user } = await renderApp("Extensions");
      const row = await ublock();
      await user.click(row.getByRole("combobox", { name: "Site access" }));
      await user.click(
        await screen.findByRole("option", { name: "On specific sites" }),
      );
      expect(host.configured).toEqual([]);
      await user.type(
        row.getByRole("textbox", { name: "Add a site" }),
        "GitHub.com",
      );
      await user.click(row.getByRole("button", { name: "Add site" }));
      await waitFor(() => {
        expect(host.state.installed[0]?.settings.site_access).toEqual([
          "github.com",
        ]);
      });
      await user.click(
        await row.findByRole("button", { name: "Remove github.com" }),
      );
      await waitFor(() => {
        expect(host.configured.at(-1)).toEqual({
          id: UBLOCK,
          settings: { site_access: [] },
        });
      });
    });

    it("refuses a site Chrome cannot grant, and a site added twice", async () => {
      const { host, user } = await renderApp("Extensions", {
        config: {
          extensions: {
            settings: { [UBLOCK]: { site_access: ["github.com"] } },
          },
        },
      });
      const row = await ublock();
      const field = row.getByRole("textbox", { name: "Add a site" });
      await user.type(field, "https://gitlab.com");
      await user.click(row.getByRole("button", { name: "Add site" }));
      await user.clear(field);
      await user.type(field, "github.com");
      await user.click(row.getByRole("button", { name: "Add site" }));
      expect(
        await screen.findByText(/https:\/\/gitlab\.com is not a site/),
      ).toBeVisible();
      expect(host.writes).toEqual([]);
      expect(row.getAllByText("github.com")).toHaveLength(1);
    });

    it("reads a config that sets a setting to null as leaving it", async () => {
      await renderApp("Extensions", {
        config: {
          extensions: { settings: { [UBLOCK]: { file_access: null } } },
        },
        writable: false,
      });
      expect(
        (await ublock()).getByRole("switch", {
          name: "Allow on local files",
        }),
      ).not.toHaveAttribute("aria-disabled", "true");
    });

    it("runs an extension when it is clicked", async () => {
      const { host, user } = await renderApp("Extensions");
      await choose(user, "Site access", "When you click it");
      await waitFor(() => {
        expect(host.configured).toEqual([
          { id: UBLOCK, settings: { site_access: "on_click" } },
        ]);
      });
    });
  });

  describe("unpacked and uninstalled through the engine", () => {
    it("loads the unpacked folder chosen in the desktop's picker", async () => {
      const { host, user } = await renderApp("Extensions", {
        writable: false,
      });
      await user.click(
        screen.getByRole("button", { name: "Load unpacked folder" }),
      );
      await waitFor(() => {
        expect(host.loaded).toEqual(["/home/me/src/my-extension"]);
      });
    });

    it("asks which profiles a folder just loaded goes on in", async () => {
      const { host, user } = await renderApp("Extensions", {
        profiles: PROFILES,
      });
      await user.click(
        screen.getByRole("button", { name: "Load unpacked folder" }),
      );
      const dialog = within(
        await screen.findByRole("dialog", { name: "Install My Extension?" }),
      );
      const work = dialog.getByRole("switch", { name: "Work" });
      expect(work).not.toBeChecked();
      expect(
        dialog.getByRole("switch", { name: "Personal" }),
      ).not.toBeChecked();
      await user.click(work);
      await user.click(dialog.getByRole("button", { name: "Install" }));
      await waitFor(() => {
        expect(host.switched).toEqual([
          { enabled: true, id: "c".repeat(32), profile: "work" },
        ]);
      });
      expect(host.uninstalled).toEqual([]);
    });

    it("uninstalls a folder just loaded when its install is canceled", async () => {
      const { host, user } = await renderApp("Extensions", {
        profiles: PROFILES,
      });
      await user.click(
        screen.getByRole("button", { name: "Load unpacked folder" }),
      );
      const dialog = within(
        await screen.findByRole("dialog", { name: "Install My Extension?" }),
      );
      await user.click(dialog.getByRole("button", { name: "Cancel" }));
      await waitFor(() => {
        expect(host.uninstalled).toEqual(["c".repeat(32)]);
      });
      expect(host.switched).toEqual([]);
    });

    it("loads nothing when the picker is canceled", async () => {
      const { host, user } = await renderApp("Extensions", { chosen: null });
      await user.click(
        screen.getByRole("button", { name: "Load unpacked folder" }),
      );
      await waitFor(() => {
        expect(host.chosen).toEqual([undefined]);
      });
      expect(host.loaded).toEqual([]);
    });

    it("uninstalls an extension the config did not install", async () => {
      const { host, user } = await renderApp("Extensions");
      await user.click(
        (await ublock()).getByRole("button", { name: "Uninstall" }),
      );
      await waitFor(() => {
        expect(host.uninstalled).toEqual([UBLOCK]);
      });
    });

    it("leaves an extension a read-only config installed", async () => {
      await renderApp("Extensions", {
        config: { extensions: { web_store: [UBLOCK] } },
        configExtensions: [UBLOCK],
        writable: false,
      });
      expect(
        (await ublock()).queryByRole("button", { name: "Uninstall" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("site permissions", () => {
    it("lists the sites with a permission and changes one", async () => {
      const { host, user } = await renderApp("Site permissions");
      await user.click(await screen.findByRole("button", { name: /^Camera/ }));
      await choose(user, "meet.example", "Block");
      await waitFor(() => {
        expect(host.state.sites.sites).toContainEqual({
          origin: "https://meet.example",
          permission: "camera",
          setting: "block",
        });
      });
    });

    it("names an extension by its name", async () => {
      const { user } = await renderApp("Site permissions");
      await user.click(
        await screen.findByRole("button", { name: /^Notifications/ }),
      );
      expect(
        await screen.findByRole("combobox", { name: "uBlock Origin Lite" }),
      ).toHaveTextContent("Block");
    });

    it("picks the camera a site gets when it names none", async () => {
      const { host, user } = await renderApp("Site permissions");
      await user.click(await screen.findByRole("button", { name: /^Camera/ }));
      expect(
        await screen.findByRole("combobox", { name: "Camera device" }),
      ).toHaveTextContent("Integrated Camera");
      await choose(user, "Camera device", "USB Camera");
      await waitFor(() => {
        expect(host.state.media.cameras[0]?.id).toBe("/dev/video2");
      });
    });

    it("lists each site's permissions", async () => {
      const { user } = await renderApp("Site permissions");
      await user.click(screen.getByRole("tab", { name: "By site" }));
      await user.click(
        await screen.findByRole("button", { name: /^meet\.example/ }),
      );
      const detail = await screen.findByRole("group", {
        name: "meet.example",
      });
      expect(
        within(detail).getByRole("combobox", { name: "Microphone" }),
      ).toHaveTextContent("Allow");
      expect(
        within(detail).getByRole("combobox", { name: "Notifications" }),
      ).toHaveTextContent("Allow");
    });

    it("removes a site's own settings", async () => {
      const { host, user } = await renderApp("Site permissions");
      await user.click(screen.getByRole("tab", { name: "By site" }));
      await user.click(
        await screen.findByRole("button", { name: /^meet\.example/ }),
      );
      await user.click(
        await screen.findByRole("button", { name: "Remove site" }),
      );
      await waitFor(() => {
        expect(host.state.sites.sites).toEqual([
          SITES.sites[2],
          SITES.sites[3],
        ]);
      });
      expect(
        await screen.findByRole("button", { name: /^maps\.example/ }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /^meet\.example/ }),
      ).not.toBeInTheDocument();
    });
  });

  describe("site data", () => {
    it("lists each site's data, largest first", async () => {
      await renderApp("Site data");
      expect(await screen.findByText("4.8 GB · 3 cookies")).toBeInTheDocument();
      expect(screen.getByText("2 kB")).toBeInTheDocument();
      expect(
        screen
          .getAllByRole("button", { name: /^Remove / })
          .map((button) => button.getAttribute("aria-label")),
      ).toEqual(["Remove mail.example's data", "Remove notes.example's data"]);
    });

    it("finds a site by its name", async () => {
      const { user } = await renderApp("Site data");
      await user.type(
        await screen.findByRole("searchbox", { name: "Search sites" }),
        "notes",
      );
      expect(screen.getByText("notes.example")).toBeInTheDocument();
      expect(screen.queryByText("mail.example")).not.toBeInTheDocument();
      await user.type(
        screen.getByRole("searchbox", { name: "Search sites" }),
        "zzz",
      );
      expect(screen.getByText("No site matches")).toBeInTheDocument();
    });

    it("removes a site's data once asked", async () => {
      const { host, user } = await renderApp("Site data");
      await user.click(
        await screen.findByRole("button", {
          name: "Remove mail.example's data",
        }),
      );
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Remove" }));
      await waitFor(() => {
        expect(host.state.siteData).toEqual([SITE_DATA[0]]);
      });
      await waitFor(() => {
        expect(screen.queryByText("mail.example")).not.toBeInTheDocument();
      });
    });
  });

  describe("agents", () => {
    const AGENTS: KnownAgents = {
      connected: [
        {
          agent: "Claude Code",
          reach: {
            type: "windows",
            windows: [
              { app: "notes", id: "n1", kind: "native", title: "Notes" },
              {
                app: undefined,
                id: "w1",
                kind: "browser",
                title: "Pull requests",
              },
            ],
          },
          session: 4,
        },
      ],
      remembered: [{ agent: "Codex", lastUsedMs: NOW }],
    };

    it("lists each agent connected now, then those remembered", async () => {
      await renderApp("Agents", { agents: AGENTS });
      expect(
        await screen.findByText("Connected now · Notes and Pull requests"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Remembered · Full control · Last used today"),
      ).toBeInTheDocument();
    });

    it("stops a connected agent and forgets a remembered one", async () => {
      const { host, user } = await renderApp("Agents", { agents: AGENTS });
      await user.click(
        await screen.findByRole("button", { name: "Stop Claude Code" }),
      );
      await user.click(screen.getByRole("button", { name: "Forget Codex" }));
      await waitFor(() => {
        expect(screen.queryByText("Codex")).not.toBeInTheDocument();
      });
      expect(host.state.agents).toEqual({ connected: [], remembered: [] });
      expect(
        screen.getByText(/No agent is connected or remembered/u),
      ).toBeInTheDocument();
    });
  });

  describe("troubleshooting", () => {
    it("turns detailed logging on", async () => {
      const { host, user } = await renderApp("Advanced");
      const detailed = await screen.findByRole("switch", {
        name: "Detailed logging",
      });
      await waitFor(() => {
        expect(detailed).toBeEnabled();
      });
      await user.click(detailed);
      await waitFor(() => {
        expect(host.state.detailed).toBe(true);
      });
      expect(detailed).toBeChecked();
    });

    it("saves the logs hidden, then opens Downloads", async () => {
      const { host, user } = await renderApp("Advanced");
      await user.click(screen.getByRole("button", { name: "Save logs" }));
      expect(
        await screen.findByText(/Saved domicile-logs-2026-11-27-091203.txt/u),
      ).toBeInTheDocument();
      expect(host.exported).toEqual([true]);
      await user.click(screen.getByRole("button", { name: "Open Downloads" }));
      expect(host.downloadsOpened.times).toBe(1);
    });

    it("saves everything once hiding is off", async () => {
      const { host, user } = await renderApp("Advanced");
      await user.click(
        screen.getByRole("switch", {
          name: "Hide web addresses and window titles",
        }),
      );
      await user.click(screen.getByRole("button", { name: "Save logs" }));
      await waitFor(() => {
        expect(host.exported).toEqual([false]);
      });
    });
  });

  describe("agents on the web", () => {
    const ADDRESS = "https://desk.mcp.domicile-desktop.com/mcp";
    const WEB: WebAgents = {
      signedIn: [{ client: "c1", lastUsedMs: NOW, name: "claude.ai" }],
      status: { address: ADDRESS, problem: undefined, ready: true },
    };

    it("turns connecting from the web on in the config", async () => {
      const { host, user } = await renderApp("Agents");
      expect(screen.queryByText("Your desktop's address")).toBeNull();
      await user.click(
        await screen.findByRole("switch", { name: "Connect from the web" }),
      );
      await waitFor(() => {
        expect(written(host.writes).agents).toEqual({ web: true });
      });
    });

    it("shows the address to copy once the relay gives it", async () => {
      await renderApp("Agents", {
        config: { agents: { web: true } },
        webAgents: WEB,
      });
      expect(await screen.findByText(ADDRESS)).toBeInTheDocument();
      expect(
        screen.getByText("Add it to the agent as a connector."),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
    });

    it("asks the desk to try again when it couldn't get ready", async () => {
      const { host, user } = await renderApp("Agents", {
        config: { agents: { web: true } },
        webAgents: {
          signedIn: [],
          status: {
            address: ADDRESS,
            problem: "Couldn't get a certificate, trying again in 2 minutes",
            ready: false,
          },
        },
      });
      await user.click(
        await screen.findByRole("button", { name: "Try again" }),
      );
      expect(host.retried.times).toBe(1);
    });

    it("signs an agent on the web out", async () => {
      const { host, user } = await renderApp("Agents", {
        config: { agents: { web: true } },
        webAgents: WEB,
      });
      await user.click(
        await screen.findByRole("button", { name: "Sign out claude.ai" }),
      );
      await waitFor(() => {
        expect(screen.queryByText("claude.ai")).toBeNull();
      });
      expect(host.state.webAgents?.signedIn).toEqual([]);
    });
  });

  describe("profiles", () => {
    const openProfiles = (writable = true) =>
      renderApp("Profiles", {
        config: { browser: BROWSER },
        profiles: PROFILES,
        writable,
      });

    it("switches an extension in one profile through the desktop", async () => {
      const { host, user } = await openProfiles();
      const personal = await profileCard("Personal");
      await user.click(
        personal.getByRole("switch", {
          name: "uBlock Origin Lite in Personal",
        }),
      );
      await waitFor(() => {
        expect(host.switched).toEqual([
          { enabled: true, id: UBLOCK, profile: "personal" },
        ]);
      });
      expect(host.writes).toEqual([]);
    });

    it("switches an extension the config switches in the config, in one click", async () => {
      const { host, user } = await openProfiles();
      const work = await profileCard("Work");
      const ublock = work.getByRole("switch", {
        name: "uBlock Origin Lite in Work",
      });
      await user.click(ublock);
      await waitFor(() => {
        expect(written(host.writes).browser.profiles.work.extensions).toEqual(
          [],
        );
      });
      // The engine still lists it on: the config's list is what shows.
      expect(ublock).not.toBeChecked();
      expect(host.switched).toEqual([]);
    });

    it("switches what a read-only config switches until the desktop restarts", async () => {
      const { host, user } = await openProfiles(false);
      const work = await profileCard("Work");
      const ublock = work.getByRole("switch", {
        name: "uBlock Origin Lite in Work",
      });
      await user.click(ublock);
      await waitFor(() => {
        expect(host.state.overrides).toEqual([
          {
            path: ["browser", "profiles", "work", "extensions"],
            value: [],
            written: [UBLOCK],
          },
        ]);
      });
      // At once, as the config says, without waiting for the engine.
      expect(ublock).not.toBeChecked();
      expect(work.getByText("Changed from your config")).toBeVisible();
      expect(host.writes).toEqual([]);
      expect(host.switched).toEqual([]);

      await user.click(
        work.getByRole("button", { name: "Reset uBlock Origin Lite in Work" }),
      );
      await waitFor(() => {
        expect(host.state.overrides).toEqual([]);
      });
      expect(ublock).toBeChecked();
    });

    it("locks the profiles themselves when the config is read-only", async () => {
      await openProfiles(false);
      expect(
        screen.getByRole("combobox", { name: "Where *.acme.com opens" }),
      ).toBeDisabled();
      expect(
        screen.queryByRole("button", { name: "Remove *.acme.com" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("combobox", { name: "Where github.com/acme opens" }),
      ).toBeEnabled();
      expect(
        screen.queryByRole("button", { name: "Make default" }),
      ).not.toBeInTheDocument();
    });

    it("adds a site through the desktop", async () => {
      const { host, user } = await openProfiles();
      await user.type(
        await screen.findByRole("textbox", { name: "Add a site" }),
        "Chase.com",
      );
      await choose(user, "Profile to open it in", "Private");
      await user.click(screen.getByRole("button", { name: "Add" }));
      await waitFor(() => {
        expect(host.pinned).toEqual([
          { profile: "private", site: "chase.com" },
        ]);
      });
      expect(
        await screen.findByRole("combobox", { name: "Where chase.com opens" }),
      ).toHaveTextContent("Private");
    });

    it("refuses a site that is already listed, pointing at its row", async () => {
      const { host, user } = await openProfiles();
      await user.type(
        await screen.findByRole("textbox", { name: "Add a site" }),
        "github.com/acme",
      );
      expect(screen.getByRole("alert")).toHaveTextContent(
        "github.com/acme already opens in Work. Change its profile in its row above.",
      );
      expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
      expect(host.pinned).toEqual([]);
    });

    it("moves the config's site in the config and the user's through the desktop", async () => {
      const { host, user } = await openProfiles();
      await screen.findByRole("combobox", { name: "Where *.acme.com opens" });
      await choose(user, "Where *.acme.com opens", "Private");
      await waitFor(() => {
        expect(written(host.writes).browser.sites).toEqual({
          "*.acme.com": "private",
        });
      });
      await user.click(
        screen.getByRole("button", { name: "Remove github.com/acme" }),
      );
      await waitFor(() => {
        expect(host.pinned).toEqual([
          { profile: "personal", site: "github.com/acme" },
        ]);
      });
    });

    it("makes a profile the default, unlisting its sites", async () => {
      const { host, user } = await openProfiles();
      const work = await profileCard("Work");
      await user.click(work.getByRole("button", { name: "Make default" }));
      await waitFor(() => {
        const { browser } = written(host.writes);
        expect(browser.default_profile).toBe("work");
        expect(browser.sites).toEqual({});
      });
    });

    it("keeps a switch made for now out of the file when the profiles change", async () => {
      const { host, user } = await openProfiles();
      const change = {
        path: ["browser", "profiles", "work", "extensions"],
        value: [],
        written: [UBLOCK],
      };
      host.state.overrides = [change];
      host.change();
      const work = await profileCard("Work");
      expect(
        await work.findByText("Changed from your config"),
      ).toBeInTheDocument();
      await user.click(work.getByRole("button", { name: "Make default" }));
      await waitFor(() => {
        expect(written(host.writes).browser.default_profile).toBe("work");
      });
      expect(written(host.writes).browser.profiles.work.extensions).toEqual([
        UBLOCK,
      ]);
      expect(host.state.overrides).toEqual([change]);
    });

    it("writes a switch into the file's list, not the tray's switches for now", async () => {
      const { host, user } = await openProfiles();
      const other = "abcdefghijklmnopabcdefghijklmnop";
      host.state.overrides = [
        {
          path: ["browser", "profiles", "work", "extensions"],
          value: [UBLOCK, other],
          written: [UBLOCK],
        },
      ];
      host.change();
      const work = await profileCard("Work");
      await user.click(
        await work.findByRole("switch", { name: "uBlock Origin Lite in Work" }),
      );
      await waitFor(() => {
        expect(written(host.writes).browser.profiles.work.extensions).toEqual(
          [],
        );
      });
    });

    it("resets a switch the tray made for now without writing the file", async () => {
      const { host, user } = await openProfiles();
      host.state.overrides = [
        {
          path: ["browser", "profiles", "work", "extensions"],
          value: [],
          written: [UBLOCK],
        },
      ];
      host.change();
      const work = await profileCard("Work");
      await user.click(
        await work.findByRole("button", {
          name: "Reset uBlock Origin Lite in Work",
        }),
      );
      await waitFor(() => {
        expect(host.state.overrides).toEqual([]);
      });
      expect(host.writes).toEqual([]);
    });

    it("moves a profile in the config's order", async () => {
      const { host, user } = await openProfiles();
      const personal = await profileCard("Personal");
      expect(
        personal.getByRole("button", { name: "Move Personal up" }),
      ).toBeDisabled();
      const work = await profileCard("Work");
      await user.click(work.getByRole("button", { name: "Move Work up" }));
      // Unordered, the config lists them by id: personal, private, work.
      await waitFor(() => {
        expect(written(host.writes).browser.order).toEqual([
          "personal",
          "work",
          "private",
        ]);
      });
    });

    it("sets any color from the well", async () => {
      const { host } = await openProfiles();
      const work = await profileCard("Work");
      const well = work.getByLabelText("Work's color, any color");
      fireEvent.change(well, { target: { value: "#2bd96b" } });
      fireEvent.blur(well);
      await waitFor(() => {
        expect(written(host.writes).browser.profiles.work?.color).toBe(
          "#2bd96b",
        );
      });
    });

    it("adds and removes a profile in the config", async () => {
      const { host, user } = await openProfiles();
      await user.type(
        await screen.findByRole("textbox", { name: "New profile's name" }),
        "Side Project",
      );
      await user.click(screen.getByRole("button", { name: "Add profile" }));
      await waitFor(() => {
        expect(written(host.writes).browser.profiles["side-project"]).toEqual({
          color: "#06b6d4",
          name: "Side Project",
          private: false,
        });
      });
      const work = await profileCard("Work");
      await user.click(work.getByRole("button", { name: "Remove Work" }));
      await waitFor(() => {
        const { browser } = written(host.writes);
        expect(Object.keys(browser.profiles)).not.toContain("work");
        expect(browser.sites).toEqual({});
      });
    });
  });

  describe("code", () => {
    it("saves an edit to the shell", async () => {
      const { host, user } = await renderApp("Advanced");
      await user.click(screen.getByRole("tab", { name: "Shell" }));
      const editor = await screen.findByRole("textbox", { name: SHELL_PATH });
      await user.type(editor, "// mine");
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(host.writes.at(-1)).toEqual({
          file: "shell",
          text: "export const Shell = runManganese();\n// mine",
        });
      });
    });

    it("cannot edit a read-only file", async () => {
      await renderApp("Advanced", { writable: false });
      expect(
        screen.getByRole("textbox", { name: CONFIG_PATH }),
      ).toHaveAttribute("readonly");
      expect(
        screen.queryByRole("button", { name: "Save" }),
      ).not.toBeInTheDocument();
    });
  });
});
