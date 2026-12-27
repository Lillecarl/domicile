import { describe, expect, it, setDefaultTimeout } from "bun:test";
import type { Options } from "@domicile-desktop/sdk/options";
import { defineOptions, onPage, option } from "@domicile-desktop/sdk/options";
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
  DeskKeys,
  EngineFlags,
  InstalledExtension,
  InstalledThemes,
  KnownAgents,
  Monitor,
  SettingsFiles,
  SitePrivacy,
  SystemKeyboard,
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
  systemKeyboard: undefined,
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
    commands: [
      {
        blocked: undefined,
        description: "",
        keys: "",
        name: "_execute_action",
      },
      {
        blocked: undefined,
        description: "Turn on for this site",
        keys: "Ctrl+Shift+L",
        name: "toggle",
      },
    ],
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

/** Four of Chromium's flags: two to change, one locked and one for Windows. */
const FLAGS: EngineFlags = {
  flags: [
    {
      chosen: 0,
      description: "Scrollbars that take no room.",
      id: "overlay-scrollbars",
      name: "Overlay Scrollbars",
      on: false,
      options: ["Default", "Enabled", "Disabled"],
      running: 0,
      running_text: undefined,
      text: undefined,
      unavailable: undefined,
    },
    {
      chosen: 1,
      description: "Gives these sites a process of their own.",
      id: "isolate-origins",
      name: "Isolate additional origins",
      on: undefined,
      options: ["Default", "Enabled"],
      running: 1,
      running_text: "https://a.example",
      text: "https://a.example",
      unavailable: undefined,
    },
    {
      chosen: 0,
      description: "Trusts sites without a certificate.",
      id: "unsafely-treat-insecure-origin-as-secure",
      name: "Insecure origins treated as secure",
      on: undefined,
      options: ["Default", "Enabled"],
      running: 0,
      running_text: undefined,
      text: undefined,
      unavailable: {
        detail: "a site without encryption would be trusted as if it had it",
        reason: "protection",
      },
    },
    {
      chosen: 0,
      description: "Draws with a newer version.",
      id: "angle-d3d11on12",
      name: "D3D11on12",
      on: false,
      options: ["Default", "Enabled", "Disabled"],
      running: 0,
      running_text: undefined,
      text: undefined,
      unavailable: { detail: "Windows", reason: "platform" },
    },
  ],
  left_out: false,
};

/** The app over a fake host with `config`, opened on `page`. */
const renderApp = async (
  page: string,
  {
    agents,
    chosen = "/home/me/src/my-extension",
    config = {},
    configExtensions = [],
    deskKeys,
    flags,
    heldKeys,
    installed = INSTALLED,
    monitors,
    options,
    profiles,
    refuse,
    sitePrivacy,
    systemKeyboard,
    themes,
    webAgents,
    writable = true,
  }: {
    /** The sites with their own ad blocking; none by default. */
    sitePrivacy?: SitePrivacy[];
    /** Agents on the web; none by default. */
    /** The installed icon and cursor themes; none by default. */
    themes?: InstalledThemes;
    webAgents?: WebAgents;
    /** The agents in now and remembered; none by default. */
    agents?: KnownAgents;
    /** The browser profiles the engine runs. */
    profiles?: BrowserProfiles;
    /** The folder the picker returns; `null` for a canceled picker. */
    chosen?: string | null;
    config?: Record<string, unknown>;
    configExtensions?: string[];
    /** The shell's and apps' keys; none by default. */
    deskKeys?: DeskKeys;
    /** Chromium's flags; none by default. */
    flags?: EngineFlags;
    /** Who holds each of these keys, which no command can take. */
    heldKeys?: Record<string, string>;
    /** The installed extensions; uBlock by default. */
    installed?: InstalledExtension[];
    /** The lit monitors; none by default. */
    monitors?: Monitor[];
    /** What the shell declares; none by default. */
    options?: Options;
    refuse?: string;
    /** The keyboard the computer was set up with; none by default. */
    systemKeyboard?: SystemKeyboard;
    writable?: boolean;
  } = {},
) => {
  const host = fakeHost({
    agents: structuredClone(agents),
    chosen: chosen ?? undefined,
    configExtensions,
    deskKeys: structuredClone(deskKeys),
    files: { ...files(config, writable, options), systemKeyboard },
    flags: structuredClone(flags),
    heldKeys,
    installed: structuredClone(installed),
    media: structuredClone(MEDIA),
    monitors,
    profiles: structuredClone(profiles),
    refuse,
    siteData: structuredClone(SITE_DATA),
    sitePrivacy: structuredClone(sitePrivacy),
    sites: structuredClone(SITES),
    themes,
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
  "Chromium flags": "Advanced",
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

    it("opens on the first page and says so when it names none Settings has", async () => {
      opened("#nowhere");
      try {
        expect(
          await screen.findByRole("heading", { level: 1, name: "Appearance" }),
        ).toBeDefined();
        expect(
          await screen.findByRole("dialog", {
            name: "Settings has no page called “nowhere”",
          }),
        ).toBeDefined();
      } finally {
        location.hash = "";
      }
    });

    it("stays on its page and says so when a new address names none", async () => {
      opened("#privacy");
      await screen.findByRole("heading", { level: 1, name: "Privacy" });
      location.hash = "#nowhere";
      act(() => {
        dispatchEvent(new HashChangeEvent("hashchange"));
      });
      try {
        expect(
          await screen.findByRole("dialog", {
            name: "Settings has no page called “nowhere”",
          }),
        ).toBeDefined();
        expect(
          screen.getByRole("heading", { level: 1, name: "Privacy" }),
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
        [
          "Appearance",
          "Displays",
          "Keyboard",
          "Touchpad & mouse",
          "Power & lock",
          "Apps",
        ],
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

  it("opens each page at its top", async () => {
    const { user } = await renderApp("Agents");
    screen.getByRole("main").scrollTop = 300;
    await user.click(screen.getByRole("button", { name: "Displays" }));
    expect(screen.getByRole("main").scrollTop).toBe(0);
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

    it("focuses on Ctrl+F, on a layout without Latin letters too", async () => {
      await renderApp("Agents");
      fireEvent.keyDown(document.body, {
        code: "KeyF",
        ctrlKey: true,
        key: "а",
      });
      expect(screen.getByRole("searchbox")).toHaveFocus();
    });

    it("shows the list for it in a window too narrow for both", async () => {
      // jsdom applies no container query.
      const narrow = document.createElement("style");
      narrow.textContent = "[data-away] { display: none; }";
      document.head.append(narrow);
      try {
        const { user } = await renderApp("Agents");
        await user.keyboard("/");
        await user.keyboard("contrast");
        expect(
          screen.getByRole("searchbox", { name: "Search settings" }),
        ).toHaveValue("contrast");
      } finally {
        narrow.remove();
      }
    });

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

    it("finds the password check by its technical name", async () => {
      const { user } = await search("pam service");
      await user.click(screen.getByRole("button", { name: /Password check/u }));
      expect(
        await screen.findByRole("textbox", { name: "Password check" }),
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

    it("lists the settings that are on their pages, and no others", async () => {
      await renderApp("Appearance");
      const main = () => within(screen.getByRole("main"));
      try {
        // Each page is opened once, as drawing one is what takes the time.
        for (const [page, settings] of Map.groupBy(
          SETTINGS,
          ({ page }) => page,
        )) {
          location.hash = `#${pageName(page)}`;
          act(() => {
            dispatchEvent(new HashChangeEvent("hashchange"));
          });
          await waitFor(() => {
            expect(
              main().getByText(PAGES[page].title, { selector: "h1" }),
            ).toBeVisible();
            expect(
              settings.filter(
                ({ title }) => main().queryAllByText(title).length === 0,
              ),
            ).toEqual([]);
            // A row that opens another page is found as that page.
            const titles = [...settings, ...Object.values(PAGES)].map(
              ({ title }) => title,
            );
            expect(
              [
                ...screen
                  .getByRole("main")
                  .querySelectorAll("[data-row] > :first-child > :first-child"),
              ]
                .map((title) => title.textContent)
                .filter((title) => !titles.includes(title)),
            ).toEqual([]);
          });
        }
      } finally {
        location.hash = "";
      }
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

    it("leaves the pointer's temporary changes to Touchpad & mouse", async () => {
      const { user } = await renderApp("Touchpad & mouse", { writable: false });
      await choose(user, "Pointer size", "Large");
      await screen.findByRole("button", { name: "Reset Pointer size" });
      await user.click(screen.getByRole("button", { name: "Appearance" }));
      await screen.findByRole("heading", { level: 1, name: "Appearance" });
      expect(
        screen.queryByRole("button", { name: "Reset all" }),
      ).not.toBeInTheDocument();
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

    it("keeps each of two changes made before the first is saved", async () => {
      const { host, user } = await renderApp("Apps");
      const { write } = host.host;
      const saving = Promise.withResolvers<void>();
      host.host.write = async (file, text) => {
        await saving.promise;
        await write(file, text);
      };
      await user.click(screen.getByRole("switch", { name: "Use the camera" }));
      await user.click(screen.getByRole("switch", { name: "Print" }));
      saving.resolve();
      await waitFor(() => {
        expect(written(host.writes)).toEqual({
          lockdown: { disable_camera: true, disable_printing: true },
        });
      });
    });

    it("puts back a field whose change the desktop refused", async () => {
      const { user } = await renderApp("Keyboard", {
        refuse: "the compositor would refuse this: no such layout",
      });
      const layout = screen.getByRole("textbox", { name: "Layout" });
      await user.clear(layout);
      await user.type(layout, "qq");
      await user.tab();
      await screen.findByText(
        "the compositor would refuse this: no such layout",
      );
      await waitFor(() => {
        expect(layout).toHaveValue("us");
      });
    });

    it("changes the layout without the variant the old one had", async () => {
      const { host, user } = await renderApp("Keyboard", {
        config: { input: { keyboard: { xkb_variant: "dvp" } } },
      });
      const layout = screen.getByRole("textbox", { name: "Layout" });
      await user.clear(layout);
      await user.type(layout, "de");
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes).input.keyboard).toEqual({
          xkb_layout: "de",
        });
      });
    });

    it("puts back a number too large for the config", async () => {
      const { user } = await renderApp("Displays");
      const scale = screen.getByRole("textbox", { name: "Highest scale" });
      await user.clear(scale);
      await user.type(scale, "5000000000");
      await user.tab();
      await waitFor(() => {
        expect(scale).toHaveValue("2");
      });
    });

    it("puts back a field whose temporary change the desktop refused", async () => {
      const { user } = await renderApp("Keyboard", {
        refuse: "no such layout",
        writable: false,
      });
      const layout = screen.getByRole("textbox", { name: "Layout" });
      await user.clear(layout);
      await user.type(layout, "qq");
      await user.tab();
      await screen.findByText("no such layout");
      await waitFor(() => {
        expect(layout).toHaveValue("us");
      });
    });

    it("keeps each of two temporary changes to a list made before the first is taken", async () => {
      const { host, user } = await renderApp("Keyboard", { writable: false });
      const { setConfigOverride } = host.host;
      const taking = Promise.withResolvers<void>();
      host.host.setConfigOverride = async (path, value) => {
        await taking.promise;
        return setConfigOverride(path, value);
      };
      const option = screen.getByRole("textbox", { name: "Add an option" });
      await user.type(option, "ctrl:nocaps{Enter}");
      await user.type(option, "compose:ralt{Enter}");
      taking.resolve();
      await waitFor(() => {
        expect(host.state.overrides?.map(({ value }) => value)).toEqual([
          ["ctrl:nocaps", "compose:ralt"],
        ]);
      });
      expect(screen.getByText("ctrl:nocaps")).toBeInTheDocument();
      expect(screen.getByText("compose:ralt")).toBeInTheDocument();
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

    it.each([
      ["shown", () => document.dispatchEvent(new Event("visibilitychange"))],
      ["given the keyboard", () => window.dispatchEvent(new Event("focus"))],
    ])("shows a loaded shell's options once %s", async (_, again) => {
      const { host } = await renderApp("Appearance");
      host.state.files = files(
        {},
        true,
        defineOptions({ gaps: option.number("Gap between windows", 8) }),
      );
      again();
      expect(
        await screen.findByRole("button", { name: /Desktop options/u }),
      ).toBeVisible();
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

    it("says which keyboard field a temporary change differs on", async () => {
      const { user } = await renderApp("Keyboard", { writable: false });
      const layout = screen.getByRole("textbox", { name: "Layout" });
      await user.clear(layout);
      await user.type(layout, "de");
      await user.tab();
      await user.click(
        await screen.findByRole("button", { name: "Reset Layout" }),
      );
      await waitFor(() => {
        expect(layout).toHaveValue("us");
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

    describe("shortcuts", () => {
      const KEYS: DeskKeys = {
        apps: [{ app: "Zoom", chord: "Ctrl+Alt+m", description: "Mute" }],
        shell: [
          {
            action: "send-shell focus left",
            chord: "Meta+h",
            description: "Move focus.",
            mode: "default",
          },
          {
            action: "exec foot",
            chord: "Ctrl+Shift+l",
            description: undefined,
            mode: "default",
          },
          {
            action: "mode default",
            chord: "Escape",
            description: undefined,
            mode: "resize",
          },
        ],
      };

      /** The text of each holder's card. */
      const card = async (name: string) =>
        (await screen.findByRole("region", { name })).textContent;

      it("lists every mode's, extensions' and apps', and flags a clash on both", async () => {
        await renderApp("Keyboard", { deskKeys: KEYS });
        expect(await card("Desktop")).toBe(
          [
            "Desktop",
            "Move focus",
            "focus left",
            "Meta+H",
            "Run foot",
            "Keeps these keys from uBlock Origin Lite: Turn on for this site",
            "Ctrl+Shift+L",
          ].join(""),
        );
        expect(await card("Resize mode")).toBe(
          "Resize modeBack to the usual keysEscape",
        );
        expect(await card("uBlock Origin Lite")).toBe(
          [
            "uBlock Origin Lite",
            "Turn on for this site",
            "Taken by the desktop: Run foot",
            "Ctrl+Shift+L",
          ].join(""),
        );
        expect(await card("Zoom")).toBe("ZoomMuteCtrl+Alt+M");
      });

      it("narrows to clashes, and to a search", async () => {
        const { user } = await renderApp("Keyboard", { deskKeys: KEYS });
        await user.click(
          await screen.findByRole("button", { name: "Show them" }),
        );
        expect(screen.queryByRole("region", { name: "Zoom" })).toBeNull();
        expect(await card("Desktop")).not.toContain("Move focus");

        await user.click(screen.getByRole("button", { name: "Show all" }));
        const search = screen.getByRole("searchbox", {
          name: "Search shortcuts",
        });
        await user.type(search, "alt+m");
        expect(await card("Zoom")).toContain("Mute");
        expect(screen.queryByRole("region", { name: "Desktop" })).toBeNull();

        await user.clear(search);
        await user.type(search, "teleport");
        expect(screen.getByText("No shortcut matches")).toBeVisible();
      });

      it("opens the page that changes extensions' keys", async () => {
        const { user } = await renderApp("Keyboard", { deskKeys: KEYS });
        await user.click(
          await screen.findByRole("button", {
            name: "Change extensions' shortcuts",
          }),
        );
        expect(
          await screen.findByRole("heading", { level: 1, name: "Extensions" }),
        ).toBeVisible();
      });

      it("lists them when the config can't be read", async () => {
        await renderApp("Keyboard", {
          config: { input: "unreadable" },
          deskKeys: KEYS,
        });
        expect(screen.queryByRole("textbox", { name: "Layout" })).toBeNull();
        expect(await card("Zoom")).toContain("Mute");
      });
    });

    describe("on a computer set up in German", () => {
      const GERMAN = {
        xkb_layout: "de",
        xkb_model: "pc105",
        xkb_options: [],
        xkb_variant: "nodeadkeys",
      };

      it("shows the computer's layout, and that it is", async () => {
        await renderApp("Keyboard", { systemKeyboard: GERMAN });
        expect(screen.getByRole("textbox", { name: "Layout" })).toHaveValue(
          "de",
        );
        expect(
          screen.getByText("The layout this computer was set up with."),
        ).toBeVisible();
      });

      it("types on us once asked to, without the computer's variant", async () => {
        const { host, user } = await renderApp("Keyboard", {
          systemKeyboard: GERMAN,
        });
        const layout = screen.getByRole("textbox", { name: "Layout" });
        await user.clear(layout);
        await user.type(layout, "us");
        await user.tab();
        await waitFor(() => {
          expect(written(host.writes).input.keyboard).toEqual({
            xkb_layout: "us",
            xkb_model: "pc105",
          });
        });
        await waitFor(() => {
          expect(
            screen.queryByText("The layout this computer was set up with."),
          ).toBeNull();
        });
      });

      it("keeps the computer's layout as the first of two keymaps", async () => {
        const { host, user } = await renderApp("Keyboard", {
          config: { input: { keyboard: { repeat: { rate: 40 } } } },
          systemKeyboard: GERMAN,
        });
        await user.type(
          screen.getByRole("textbox", { name: "New keymap name" }),
          "us",
        );
        await user.click(screen.getByRole("button", { name: "Add keymap" }));
        await waitFor(() => {
          expect(written(host.writes).input.keyboard).toEqual({
            keymaps: [
              {
                name: "nodeadkeys",
                xkb_layout: "de",
                xkb_model: "pc105",
                xkb_variant: "nodeadkeys",
              },
              { name: "us" },
            ],
            repeat: { rate: 40 },
          });
        });
      });

      it("stays on the one keymap left when it is us", async () => {
        const { host, user } = await renderApp("Keyboard", {
          config: {
            input: {
              keyboard: {
                keymaps: [{ name: "de", xkb_layout: "de" }, { name: "us" }],
              },
            },
          },
          systemKeyboard: GERMAN,
        });
        await user.click(screen.getByRole("button", { name: "Remove de" }));
        await waitFor(() => {
          expect(written(host.writes).input.keyboard).toEqual({
            xkb_layout: "us",
          });
        });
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

      it("keeps how keys repeat on the keyboard when a keymap is added", async () => {
        const repeat = { delay_ms: 300, rate: 30 };
        const { host, user } = await renderApp("Keyboard", {
          config: { input: { keyboard: { repeat, xkb_variant: "dvp" } } },
        });
        await user.type(
          screen.getByRole("textbox", { name: "New keymap name" }),
          "us",
        );
        await user.click(screen.getByRole("button", { name: "Add keymap" }));
        await waitFor(() => {
          expect(written(host.writes).input.keyboard).toEqual({
            ...TWO.input.keyboard,
            repeat,
          });
        });
      });

      it("changes a keymap's layout without the variant the old one had", async () => {
        const { host, user } = await renderApp("Keyboard", { config: TWO });
        const layout = screen.getByRole("textbox", { name: "dvp layout" });
        await user.clear(layout);
        await user.type(layout, "de");
        await user.tab();
        await waitFor(() => {
          expect(written(host.writes).input.keyboard).toEqual({
            keymaps: [{ name: "dvp", xkb_layout: "de" }, { name: "us" }],
          });
        });
      });

      it("goes on to the next field after a keymap's new name", async () => {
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
        expect(
          screen.getByRole("textbox", { name: "qwerty layout" }),
        ).toHaveFocus();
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

      it("keeps how keys repeat when one keymap is left", async () => {
        const repeat = { rate: 40 };
        const { host, user } = await renderApp("Keyboard", {
          config: { input: { keyboard: { ...TWO.input.keyboard, repeat } } },
        });
        await user.click(screen.getByRole("button", { name: "Remove us" }));
        await waitFor(() => {
          expect(written(host.writes).input.keyboard).toEqual({
            repeat,
            xkb_variant: "dvp",
          });
        });
      });
    });

    it("picks an installed icon theme", async () => {
      const { host, user } = await renderApp("Appearance", {
        themes: {
          cursors: [],
          icons: [{ name: "Papirus-Dark", title: "Papirus Dark" }],
        },
      });
      const themes = screen.getByRole("combobox", { name: "Icon theme" });
      expect(themes).toHaveTextContent("Default");
      await user.click(themes);
      await user.click(
        await screen.findByRole("option", { name: "Papirus Dark" }),
      );
      await waitFor(() => {
        expect(written(host.writes)).toEqual({
          theme: { icon_theme: "Papirus-Dark" },
        });
      });
    });

    it("goes back to the default icon theme", async () => {
      const { host, user } = await renderApp("Appearance", {
        config: { theme: { icon_theme: "Papirus-Dark" } },
      });
      await user.click(screen.getByRole("combobox", { name: "Icon theme" }));
      await user.click(await screen.findByRole("option", { name: "Default" }));
      await waitFor(() => {
        expect(written(host.writes)).toEqual({});
      });
    });

    it("shows an icon theme that isn't installed", async () => {
      await renderApp("Appearance", {
        config: { theme: { icon_theme: "Gone" } },
      });
      expect(
        screen.getByRole("combobox", { name: "Icon theme" }),
      ).toHaveTextContent("Gone");
    });

    it("sets the font apps follow", async () => {
      const { host, user } = await renderApp("Appearance");
      await user.type(
        screen.getByRole("textbox", { name: "Font" }),
        "Inter 11",
      );
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes)).toEqual({
          theme: { font_name: "Inter 11" },
        });
      });
    });

    it("sets how large apps draw text, and shows a size of the config's own", async () => {
      const { host, user } = await renderApp("Appearance", {
        config: { theme: { text_scale_percent: 110 } },
      });
      expect(
        screen.getByRole("combobox", { name: "Text size" }),
      ).toHaveTextContent("110%");
      await choose(user, "Text size", "130%");
      await waitFor(() => {
        expect(written(host.writes)).toEqual({
          theme: { text_scale_percent: 130 },
        });
      });
    });

    describe("the touchpad and mouse", () => {
      it("changes one mode's pointer theme and keeps the other's", async () => {
        const { host, user } = await renderApp("Touchpad & mouse", {
          config: { theme: { cursor_theme: { dark: "Ice", light: "Ink" } } },
          themes: { cursors: [{ name: "Snow", title: "Snow" }], icons: [] },
        });
        await user.click(
          screen.getByRole("combobox", { name: "Pointer theme when dark" }),
        );
        await user.click(await screen.findByRole("option", { name: "Snow" }));
        await waitFor(() => {
          expect(written(host.writes).theme).toEqual({
            cursor_theme: { dark: "Snow", light: "Ink" },
          });
        });
      });

      it("says which mode's pointer theme a temporary change differs on", async () => {
        const { user } = await renderApp("Touchpad & mouse", {
          config: { theme: { cursor_theme: { dark: "Ice", light: "Ink" } } },
          themes: { cursors: [{ name: "Snow", title: "Snow" }], icons: [] },
          writable: false,
        });
        await choose(user, "Pointer theme when dark", "Snow");
        expect(
          await screen.findByRole("button", {
            name: "Reset Pointer theme when dark",
          }),
        ).toBeInTheDocument();
        expect(
          screen.queryByRole("button", {
            name: "Reset Pointer theme when light",
          }),
        ).not.toBeInTheDocument();
      });

      it("writes a change, and removes it once it is the default again", async () => {
        const { host, user } = await renderApp("Touchpad & mouse");
        await user.click(
          screen.getByRole("switch", { name: "Natural scrolling" }),
        );
        await waitFor(() => {
          expect(written(host.writes)).toEqual({
            input: { touchpad: { natural_scroll: true } },
          });
        });
        await user.click(
          screen.getByRole("switch", { name: "Natural scrolling" }),
        );
        await waitFor(() => {
          expect(written(host.writes)).toEqual({});
        });
      });

      it("sets speeds on a scale whose middle is the default", async () => {
        const { host, user } = await renderApp("Touchpad & mouse", {
          config: { input: { mouse: { speed: -0.1 } } },
        });
        screen.getByRole("slider", { name: "Mouse speed" }).focus();
        await user.keyboard("{ArrowRight}");
        await waitFor(() => {
          expect(written(host.writes)).toEqual({});
        });
        screen.getByRole("slider", { name: "Scroll speed" }).focus();
        await user.keyboard("{End}");
        await waitFor(() => {
          expect(written(host.writes)).toEqual({
            input: { touchpad: { scroll_factor: 4 } },
          });
        });
      });

      it("keeps a typing pause of another kind on, and turns it off", async () => {
        const { host, user } = await renderApp("Touchpad & mouse", {
          config: { input: { touchpad: { disable_while_typing: "libinput" } } },
        });
        const pause = screen.getByRole("switch", {
          name: "Pause while typing",
        });
        expect(pause).toBeChecked();
        await user.click(pause);
        await waitFor(() => {
          expect(written(host.writes).input.touchpad).toEqual({
            disable_while_typing: "disabled",
          });
        });
      });

      it("has no drags to set while a tap doesn't click", async () => {
        await renderApp("Touchpad & mouse", {
          config: { input: { touchpad: { tap: false } } },
        });
        for (const name of [
          "Tap twice and hold to drag",
          "Keep dragging when a finger lifts",
        ]) {
          expect(screen.getByRole("switch", { name })).toHaveAttribute(
            "aria-disabled",
            "true",
          );
        }
      });

      it("shows a pointer size of the config's own, and changes it", async () => {
        const { host, user } = await renderApp("Touchpad & mouse", {
          config: { theme: { cursor_size: 30 } },
        });
        expect(
          screen.getByRole("combobox", { name: "Pointer size" }),
        ).toHaveTextContent("30 pixels");
        await choose(user, "Pointer size", "Large");
        await waitFor(() => {
          expect(written(host.writes).theme).toEqual({ cursor_size: 36 });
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
      expect(screen.getAllByText("seconds")).toHaveLength(2);
      await user.clear(after);
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes)).toEqual({});
      });
    });

    it.each([
      ["0", "Type a number above 0"],
      ["12.5", "12.5 is not a whole number"],
    ])("says why it can't lock after %s seconds", async (typed, why) => {
      const { host, user } = await renderApp("Power & lock");
      await user.type(
        screen.getByRole("textbox", { name: "Lock after (seconds)" }),
        `${typed}{Enter}`,
      );
      expect(await screen.findByText(why)).toBeVisible();
      expect(host.writes).toEqual([]);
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

    it("checks the password with another service, without the spaces around it", async () => {
      const { host, user } = await renderApp("Power & lock");
      await user.type(
        screen.getByRole("textbox", { name: "Password check" }),
        " login ",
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
      await user.clear(screen.getByRole("textbox", { name: "Password check" }));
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
        const { browser } = written(host.writes);
        const { profiles } = browser;
        // The rest of `browser` stays at whatever the desktop's defaults are.
        expect(Object.keys(browser)).toEqual(["profiles"]);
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
        const { browser } = written(host.writes);
        expect(Object.keys(browser)).toEqual(["profiles"]);
        expect(browser.profiles.default.protections).toEqual({
          block_ads_and_trackers: "strict",
        });
      });
    });

    it("says ad blocking differs from a read-only config, and resets it", async () => {
      const { user } = await renderApp("Privacy", {
        config: { browser: BROWSER },
        writable: false,
      });
      await choose(user, "Block ads and trackers", "Strict");
      await user.click(
        await screen.findByRole("button", {
          name: "Reset Block ads and trackers",
        }),
      );
      await waitFor(() => {
        expect(
          screen.getByRole("combobox", { name: "Block ads and trackers" }),
        ).toHaveTextContent("Standard");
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
            hidden: [],
            profile: "personal",
            protections: {},
            site: "secure.chase.com",
          },
          {
            block_ads_and_trackers: "strict",
            hidden: [],
            profile: "personal",
            protections: {},
            site: "news.example",
          },
          {
            block_ads_and_trackers: undefined,
            hidden: [],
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
            hidden: [],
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
            hidden: [],
            profile: "personal",
            protections: {},
            site: "news.example",
          },
          {
            block_ads_and_trackers: "off",
            hidden: [],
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

    it("clears a site's protections and leaves what's hidden on it", async () => {
      const hidden = [{ name: "Newsletter", selector: ".promo" }];
      const { host, user } = await renderApp("Privacy", {
        config: { browser: BROWSER },
        sitePrivacy: [
          {
            block_ads_and_trackers: "strict",
            hidden,
            profile: "personal",
            protections: {},
            site: "news.example",
          },
          {
            block_ads_and_trackers: undefined,
            hidden,
            profile: "personal",
            protections: {},
            site: "harborpost.example",
          },
        ],
      });
      const sites = await profileCard("Sites you changed");
      expect(sites.queryByText("harborpost.example")).toBeNull();

      await user.click(
        sites.getByRole("button", { name: "Remove news.example" }),
      );
      await waitFor(() => {
        expect(
          screen.queryByRole("region", { name: "Sites you changed" }),
        ).toBeNull();
      });
      expect(
        host.state.sitePrivacy?.map(({ hidden, site }) => ({ hidden, site })),
      ).toEqual([
        { hidden, site: "harborpost.example" },
        { hidden, site: "news.example" },
      ]);
    });

    it("lists what the profile hid, and shows a part again", async () => {
      const { host, user } = await renderApp("Privacy", {
        config: { browser: BROWSER },
        sitePrivacy: [
          {
            block_ads_and_trackers: undefined,
            hidden: [
              { name: "Newsletter", selector: ".promo" },
              { name: "Harbor cruise", selector: "#cruise" },
            ],
            profile: "personal",
            protections: {},
            site: "harborpost.example",
          },
          {
            block_ads_and_trackers: undefined,
            hidden: [{ name: "Ferry times", selector: "#ferry" }],
            profile: "work",
            protections: {},
            site: "ferries.example",
          },
        ],
      });
      const parts = await profileCard("Parts you hid");
      expect(parts.getAllByText("harborpost.example")).toHaveLength(2);
      expect(parts.queryByText("Ferry times")).toBeNull();

      await user.click(
        parts.getByRole("button", {
          name: "Show Newsletter again on harborpost.example",
        }),
      );
      await waitFor(() => {
        expect(parts.queryByText("Newsletter")).toBeNull();
      });
      expect(parts.getByText("Harbor cruise")).toBeInTheDocument();
      expect(
        host.state.sitePrivacy?.map(({ hidden }) => hidden),
      ).toContainEqual([{ name: "Harbor cruise", selector: "#cruise" }]);
    });

    it("shows neither card while no site has its own", async () => {
      await renderApp("Privacy");
      await profileCard("Website protections");
      expect(
        screen.queryByRole("region", { name: "Sites you changed" }),
      ).toBeNull();
      expect(
        screen.queryByRole("region", { name: "Parts you hid" }),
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

    it("adds a described display right of the others", async () => {
      const first = { name: "left", position: [-100, 50], size: [800, 600] };
      const { host, user } = await renderApp("Displays", {
        config: { output: { displays: [first] } },
      });
      await user.type(
        screen.getByRole("textbox", { name: "New display name" }),
        "right{Enter}",
      );
      await waitFor(() => {
        expect(written(host.writes).output.displays).toEqual([
          first,
          { name: "right", position: [700, 50], size: [1920, 1080] },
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
            mode: [3840, 2160],
            names: [
              "drm-1",
              "DEL DELL U3219Q 2ZLS413",
              "Dell Inc. DELL U3219Q 2ZLS413",
            ],
          },
          { hdr: "off", mode: [1920, 1080], names: ["drm-2"] },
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

    it("starts a new profile with the monitors plugged in", async () => {
      const { host, user } = await renderApp("Displays", {
        monitors: [
          {
            hdr: "off",
            mode: [3840, 2160],
            names: ["drm-1", "DEL DELL U3219Q 2ZLS413"],
          },
        ],
      });
      await user.type(
        screen.getByRole("textbox", { name: "New profile name" }),
        "desk",
      );
      await user.click(screen.getByRole("button", { name: "Add profile" }));
      await waitFor(() => {
        expect(written(host.writes).output.profiles).toEqual([
          { displays: [{ display: "DEL DELL U3219Q 2ZLS413" }], name: "desk" },
        ]);
      });
    });

    it("starts a new profile with a monitor plugged in since the page opened", async () => {
      const left = "DEL DELL U3219Q 2ZLS413";
      const right = "DEL DELL U3219Q 7XKQ213";
      const monitor = (name: string): Monitor => ({
        hdr: "off",
        mode: [3840, 2160],
        names: [name],
      });
      const { host, user } = await renderApp("Displays", {
        monitors: [monitor(left)],
      });
      host.state.monitors = [monitor(left), monitor(right)];
      host.change();
      await act(async () => {
        await host.host.monitors();
      });
      await user.type(
        screen.getByRole("textbox", { name: "New profile name" }),
        "desk",
      );
      await user.click(screen.getByRole("button", { name: "Add profile" }));
      await waitFor(() => {
        expect(written(host.writes).output.profiles).toEqual([
          {
            displays: [{ display: left }, { display: right }],
            name: "desk",
          },
        ]);
      });
    });

    it("goes on to the next control after a profile's new name", async () => {
      const { host, user } = await renderApp("Displays", {
        config: {
          output: {
            profiles: [{ displays: [{ display: "drm-1" }], name: "desk" }],
          },
        },
      });
      const name = screen.getByRole("textbox", { name: "Profile 1 name" });
      await user.clear(name);
      await user.type(name, "home");
      await user.tab();
      await waitFor(() => {
        expect(written(host.writes).output.profiles[0].name).toBe("home");
      });
      expect(screen.getByRole("switch", { name: "drm-1" })).toHaveFocus();
    });

    describe("a profile's arrangement", () => {
      const TWO = {
        output: {
          profiles: [
            {
              displays: [
                { display: "drm-1", scale: 2 },
                { display: "drm-9", enabled: false },
                { display: "drm-2" },
              ],
              name: "desk",
            },
          ],
        },
      };
      const monitors: Monitor[] = [
        { hdr: "off", mode: [3840, 2160], names: ["drm-1"] },
        { hdr: "off", mode: [1920, 1080], names: ["drm-2"] },
      ];

      const swapped = [
        {
          displays: [
            { display: "drm-1", position: [1920, 0], scale: 2 },
            { display: "drm-9", enabled: false },
            { display: "drm-2", position: [0, 0] },
          ],
          name: "desk",
        },
      ];

      it("moves a monitor over with an arrow key, and places the others", async () => {
        const { host, user } = await renderApp("Displays", {
          config: TWO,
          monitors,
        });
        const map = within(
          await screen.findByRole("group", { name: "desk arrangement" }),
        );
        expect(map.getAllByRole("button")).toHaveLength(2);
        map.getByRole("button", { name: "drm-1" }).focus();
        await user.keyboard("{ArrowRight}");
        await waitFor(() => {
          expect(written(host.writes).output.profiles).toEqual(swapped);
        });
      });

      it("puts a dragged monitor against the other's far edge", async () => {
        const { host } = await renderApp("Displays", { config: TWO, monitors });
        const map = await screen.findByRole("group", {
          name: "desk arrangement",
        });
        // The map shows 4800 logical pixels across, so one is ten.
        map.getBoundingClientRect = () => new DOMRect(0, 0, 480, 200);
        const monitor = within(map).getByRole("button", { name: "drm-1" });
        monitor.setPointerCapture = () => undefined;
        fireEvent.pointerDown(monitor, { button: 0, clientX: 90, clientY: 90 });
        fireEvent.pointerMove(monitor, { clientX: 460, clientY: 95 });
        fireEvent.pointerUp(monitor);
        await waitFor(() => {
          expect(written(host.writes).output.profiles).toEqual(swapped);
        });
      });

      it("keeps the monitors touching when one's scale changes", async () => {
        const { host, user } = await renderApp("Displays", {
          config: {
            output: {
              profiles: [
                {
                  displays: [
                    { display: "drm-1", position: [0, 0] },
                    { display: "drm-9", enabled: false },
                    { display: "drm-2", position: [3840, 0] },
                  ],
                  name: "desk",
                },
              ],
            },
          },
          monitors,
        });
        await screen.findByRole("group", { name: "desk arrangement" });
        const scale = screen.getByRole("textbox", { name: "drm-1 scale" });
        await user.clear(scale);
        await user.type(scale, "2");
        await user.tab();
        await waitFor(() => {
          expect(written(host.writes).output.profiles).toEqual([
            {
              displays: [
                { display: "drm-1", position: [0, 0], scale: 2 },
                { display: "drm-9", enabled: false },
                { display: "drm-2", position: [1920, 0] },
              ],
              name: "desk",
            },
          ]);
        });
      });

      it("leaves a monitor that was only pressed", async () => {
        const { host } = await renderApp("Displays", { config: TWO, monitors });
        const map = await screen.findByRole("group", {
          name: "desk arrangement",
        });
        const monitor = within(map).getByRole("button", { name: "drm-1" });
        monitor.setPointerCapture = () => undefined;
        fireEvent.pointerDown(monitor, { button: 0, clientX: 90, clientY: 90 });
        fireEvent.pointerUp(monitor);
        expect(host.writes).toEqual([]);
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
    const PLACED = defineOptions({
      nightLight: onPage("displays", {
        dim: option.toggle("Dim at night", false),
        warmth: option.number("Warmth", 50),
      }),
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

    it("says which option a temporary change differs on, and resets it", async () => {
      const { host, user } = await renderApp("Desktop options", {
        config: { shell_options: { wallpaper: { minutes: 5 } } },
        options: OPTIONS,
        writable: false,
      });
      await user.click(screen.getByRole("switch", { name: "Show seconds" }));
      await choose(user, "Clock format", "12h");
      await user.click(
        await screen.findByRole("button", { name: "Reset Clock format" }),
      );
      await waitFor(() => {
        expect(host.state.overrides?.map(({ path }) => path)).toEqual([
          ["shell_options", "clock", "seconds"],
        ]);
      });
      expect(
        screen.getByRole("button", { name: "Reset Show seconds" }),
      ).toBeInTheDocument();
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

    it("shows a group on the page it names, writing a change where it was", async () => {
      const { host, user } = await renderApp("Displays", { options: PLACED });
      expect(
        within(screen.getByRole("region", { name: "Night light" })).getByRole(
          "textbox",
          { name: "Warmth" },
        ),
      ).toHaveValue("50");
      await user.click(screen.getByRole("switch", { name: "Dim at night" }));
      await waitFor(() => {
        expect(written(host.writes).shell_options).toEqual({
          nightLight: { dim: true },
        });
      });
    });

    it("counts a temporary change to an option on its page", async () => {
      const { host } = await renderApp("Displays", {
        options: PLACED,
        writable: false,
      });
      host.state.overrides = [
        {
          path: ["shell_options", "nightLight", "dim"],
          value: true,
          written: undefined,
        },
      ];
      host.change();
      expect(
        await screen.findByRole("button", { name: "Reset Dim at night" }),
      ).toBeVisible();
    });

    it("opens the page of an option it finds", async () => {
      const { user } = await renderApp("Agents", { options: PLACED });
      await user.type(
        screen.getByRole("searchbox", { name: "Search settings" }),
        "warmth",
      );
      await user.click(screen.getByRole("button", { name: /^Warmth/u }));
      expect(
        await screen.findByRole("heading", { level: 1, name: "Displays" }),
      ).toBeVisible();
    });

    it("leaves out Desktop options when every option has a page", async () => {
      const { user } = await renderApp("Appearance", { options: PLACED });
      expect(
        screen.queryByRole("button", { name: "Desktop options" }),
      ).toBeNull();
      await user.type(
        screen.getByRole("searchbox", { name: "Search settings" }),
        "desktop options",
      );
      expect(
        screen.queryByRole("button", { name: "Desktop options" }),
      ).toBeNull();
    });

    it.each([
      ["This desktop has no options of its own.", undefined],
      [
        "This desktop's options are on the pages they go with, such as Appearance.",
        PLACED,
      ],
    ])("says on Desktop options: %s", async (says, declared) => {
      await renderApp("Appearance", {
        ...(declared !== undefined && { options: declared }),
      });
      location.hash = "#shell";
      act(() => {
        dispatchEvent(new HashChangeEvent("hashchange"));
      });
      expect(await screen.findByText(says)).toBeVisible();
      location.hash = "";
    });
  });

  describe("extensions", () => {
    it("says when no extension is installed", async () => {
      await renderApp("Extensions", { installed: [] });
      expect(await screen.findByText("No extensions yet")).toBeInTheDocument();
    });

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
          expect(lines).toHaveLength(6);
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

    it("gives a command keys, and none when they are cleared", async () => {
      const { host, user } = await renderApp("Extensions");
      const row = await ublock();
      const keys = row.getByRole("textbox", {
        name: "Keys for Turn on for this site",
      });
      expect(keys).toHaveValue("Ctrl+Shift+L");
      await user.clear(keys);
      await user.type(keys, "Alt+Shift+T{Enter}");
      await waitFor(() => {
        expect(host.configured).toEqual([
          { id: UBLOCK, settings: { commands: { toggle: "Alt+Shift+T" } } },
        ]);
      });
      await user.clear(keys);
      await user.tab();
      await waitFor(() => {
        expect(host.configured.at(-1)).toEqual({
          id: UBLOCK,
          settings: { commands: { toggle: "" } },
        });
      });
      expect(host.writes).toEqual([]);
    });

    it("says in the row who holds keys a command can't have", async () => {
      const { host, user } = await renderApp("Extensions", {
        heldKeys: { "Ctrl+F": "the desktop" },
      });
      const row = await ublock();
      await user.type(
        row.getByRole("textbox", { name: "Keys for Activate the extension" }),
        "Ctrl+F{Enter}",
      );
      expect(
        await row.findByText("Ctrl+F is taken by the desktop"),
      ).toBeVisible();
      expect(host.configured).toEqual([]);
    });

    it("names who holds the keys the config gives a command", async () => {
      const installed = structuredClone(INSTALLED);
      for (const command of installed[0]?.commands ?? []) {
        command.keys = "";
        if (command.name === "toggle") {
          command.blocked = {
            holder: "Bitwarden: Fill in",
            keys: "Alt+Shift+T",
          };
        }
      }
      await renderApp("Extensions", {
        config: {
          extensions: {
            settings: { [UBLOCK]: { commands: { toggle: "Alt+Shift+T" } } },
          },
        },
        installed,
      });
      expect(
        (await ublock()).getByText(
          "Alt+Shift+T is taken by Bitwarden: Fill in",
        ),
      ).toBeVisible();
    });

    it("changes keys the config gives in the config", async () => {
      const { host, user } = await renderApp("Extensions", {
        config: {
          extensions: {
            settings: { [UBLOCK]: { commands: { toggle: "Alt+Shift+T" } } },
          },
        },
      });
      const keys = (await ublock()).getByRole("textbox", {
        name: "Keys for Turn on for this site",
      });
      expect(keys).toHaveValue("Alt+Shift+T");
      await user.clear(keys);
      await user.type(keys, "Alt+Shift+K{Enter}");
      await waitFor(() => {
        expect(written(host.writes)).toEqual({
          extensions: {
            settings: { [UBLOCK]: { commands: { toggle: "Alt+Shift+K" } } },
          },
        });
      });
      expect(host.configured).toEqual([]);
    });

    it("leaves keys a read-only config gives, and no others", async () => {
      await renderApp("Extensions", {
        config: {
          extensions: { settings: { [UBLOCK]: { commands: { toggle: "" } } } },
        },
        writable: false,
      });
      const row = await ublock();
      const locked = row.getByRole("textbox", {
        name: "Keys for Turn on for this site",
      });
      expect(locked).toBeDisabled();
      expect(locked).toHaveValue("");
      expect(
        row.getByRole("textbox", { name: "Keys for Activate the extension" }),
      ).toBeEnabled();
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

    it("shows where a folder went on when the desktop refused one profile", async () => {
      const { host, user } = await renderApp("Extensions", {
        profiles: PROFILES,
      });
      const { setExtensionEnabled } = host.host;
      host.host.setExtensionEnabled = (id, enabled, profile) =>
        profile === "personal"
          ? Promise.reject(new Error("the profile is gone"))
          : setExtensionEnabled(id, enabled, profile);
      await user.click(
        screen.getByRole("button", { name: "Load unpacked folder" }),
      );
      const dialog = within(
        await screen.findByRole("dialog", { name: "Install My Extension?" }),
      );
      await user.click(dialog.getByRole("switch", { name: "Personal" }));
      await user.click(dialog.getByRole("switch", { name: "Work" }));
      await user.click(dialog.getByRole("button", { name: "Install" }));
      expect(
        await screen.findByText("the profile is gone"),
      ).toBeInTheDocument();
      const on = await screen.findByRole("list", {
        name: "My Extension is on in",
      });
      expect(within(on).getByText("Work")).toBeInTheDocument();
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

    // A browser window can allow a site while this one is open.
    it("lists what changed in other windows when it gains focus", async () => {
      const { host, user } = await renderApp("Site permissions");
      await user.click(await screen.findByRole("button", { name: /^Camera/ }));
      host.state.media.cameras = [
        { id: "/dev/video9", name: "Desk Camera" },
        ...host.state.media.cameras,
      ];
      host.state.sites.sites.push({
        origin: "https://new.example",
        permission: "camera",
        setting: "allow",
      });
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });

      expect(await screen.findByText("new.example")).toBeInTheDocument();
      await waitFor(() => {
        expect(
          screen.getByRole("combobox", { name: "Camera device" }),
        ).toHaveTextContent("Desk Camera");
      });
    });

    it("adds a site on Enter", async () => {
      const { host, user } = await renderApp("Site permissions");
      await user.click(await screen.findByRole("button", { name: /^Camera/ }));
      const address = screen.getByRole("textbox", { name: "Add a site" });
      await user.type(address, "chat.example.com{Enter}");
      expect(
        await screen.findByRole("combobox", { name: "chat.example.com" }),
      ).toHaveTextContent("Allow");
      expect(address).toHaveValue("");
      expect(host.state.sites.sites.at(-1)?.origin).toBe(
        "https://chat.example.com",
      );
    });

    it("takes http for an address on this computer that names no scheme", async () => {
      const { host, user } = await renderApp("Site permissions");
      await user.click(await screen.findByRole("button", { name: /^Camera/ }));
      const address = screen.getByRole("textbox", { name: "Add a site" });
      for (const typed of [
        "localhost:3000",
        "app.localhost",
        "127.0.0.1:8080",
        "[::1]:5173",
        "https://localhost:8443",
        "localhost.example",
      ]) {
        await user.clear(address);
        fireEvent.change(address, { target: { value: typed } });
        await user.click(screen.getByRole("button", { name: "Add site" }));
      }
      await waitFor(() => {
        expect(
          host.state.sites.sites
            .slice(SITES.sites.length)
            .map(({ origin }) => origin),
        ).toEqual([
          "http://localhost:3000",
          "http://app.localhost",
          "http://127.0.0.1:8080",
          "http://[::1]:5173",
          "https://localhost:8443",
          "https://localhost.example",
        ]);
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

  describe("removing a site", () => {
    const openMeet = async () => {
      const app = await renderApp("Site permissions");
      await app.user.click(screen.getByRole("tab", { name: "By site" }));
      await app.user.click(
        await screen.findByRole("button", { name: /^meet\.example/ }),
      );
      return app;
    };

    it("removes a setting the site got while the page was open", async () => {
      const { host, user } = await openMeet();
      host.state.sites.sites.push({
        origin: "https://meet.example",
        permission: "location",
        setting: "allow",
      });
      await user.click(screen.getByRole("button", { name: "Remove site" }));
      await waitFor(() => {
        expect(host.state.sites.sites).toEqual([
          SITES.sites[2],
          SITES.sites[3],
        ]);
      });
    });

    it("shows what is left when the desktop refuses part of it", async () => {
      const { host, user } = await openMeet();
      const { setSitePermission } = host.host;
      host.host.setSitePermission = (site) =>
        site.permission === "camera"
          ? Promise.reject(new Error("no camera today"))
          : setSitePermission(site);
      await user.click(screen.getByRole("button", { name: "Remove site" }));
      expect(await screen.findByText("no camera today")).toBeInTheDocument();
      expect(
        await screen.findByRole("button", {
          name: /^meet\.example\s*1 permission$/,
        }),
      ).toBeInTheDocument();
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

  describe("Chromium flags", () => {
    it("finds a flag by its name, description or id", async () => {
      const { user } = await renderApp("Chromium flags", { flags: FLAGS });
      const search = await screen.findByRole("searchbox", {
        name: "Search flags",
      });
      await user.type(search, "room scroll");
      expect(screen.getByText("#overlay-scrollbars")).toBeInTheDocument();
      expect(screen.queryByText("#isolate-origins")).not.toBeInTheDocument();
      await user.clear(search);
      await user.type(search, "isolate-origins");
      expect(screen.getByText("#isolate-origins")).toBeInTheDocument();
      await user.type(search, "zzz");
      expect(screen.getByText("No flag matches")).toBeInTheDocument();
    });

    it("lists the flags that can't be changed with why", async () => {
      const { user } = await renderApp("Chromium flags", { flags: FLAGS });
      await user.click(
        await screen.findByRole("button", { name: "Unavailable (2)" }),
      );
      expect(screen.getByText("Only for Windows.")).toBeInTheDocument();
      expect(
        screen.getByText(
          "Locked to keep you safe: a site without encryption would be trusted as if it had it.",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    });

    it("changes a flag, then restarts the browser once told to", async () => {
      const { host, user } = await renderApp("Chromium flags", {
        flags: FLAGS,
      });
      await screen.findByRole("combobox", { name: "Overlay Scrollbars" });
      expect(screen.getByText("Default (off)")).toBeInTheDocument();
      await choose(user, "Overlay Scrollbars", "Enabled");
      expect(
        await screen.findByText("1 change waits for the browser to restart."),
      ).toBeInTheDocument();
      expect(host.state.flags?.flags[0]?.chosen).toBe(1);
      await user.click(screen.getByRole("button", { name: "Restart browser" }));
      expect(host.restarted.times).toBe(0);
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Restart" }));
      expect(host.restarted.times).toBe(1);
    });

    it("changes a flag's text once the field is left", async () => {
      const { host, user } = await renderApp("Chromium flags", {
        flags: FLAGS,
      });
      const text = await screen.findByRole("textbox", {
        name: "Text for Isolate additional origins",
      });
      await user.type(text, ",https://b.example");
      expect(host.state.flags?.flags[1]?.text).toBe("https://a.example");
      await user.tab();
      await waitFor(() => {
        expect(host.state.flags?.flags[1]?.text).toBe(
          "https://a.example,https://b.example",
        );
      });
      expect(
        await screen.findByText("Changes when the browser restarts"),
      ).toBeInTheDocument();
    });

    it("lists the changed flags and resets them all", async () => {
      const { host, user } = await renderApp("Chromium flags", {
        flags: FLAGS,
      });
      await user.click(
        await screen.findByRole("button", { name: "Changed (1)" }),
      );
      expect(screen.getByText("#isolate-origins")).toBeInTheDocument();
      expect(screen.queryByText("#overlay-scrollbars")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Reset all" }));
      expect(
        await screen.findByText("Every flag is at its default"),
      ).toBeInTheDocument();
      expect(host.state.flags?.flags[1]?.chosen).toBe(0);
    });

    it("resets a flag that has since been locked", async () => {
      const { host, user } = await renderApp("Chromium flags", {
        flags: {
          ...FLAGS,
          flags: FLAGS.flags.map((flag) =>
            flag.id === "angle-d3d11on12" ? { ...flag, chosen: 1 } : flag,
          ),
        },
      });
      await user.click(
        await screen.findByRole("button", { name: "Unavailable (2)" }),
      );
      await user.click(screen.getByRole("button", { name: "Reset D3D11on12" }));
      await waitFor(() => {
        expect(host.state.flags?.flags[3]?.chosen).toBe(0);
      });
    });

    it("says when the browser started without them", async () => {
      await renderApp("Chromium flags", {
        flags: {
          flags: FLAGS.flags.map((flag) => ({
            ...flag,
            running: 0,
            running_text: undefined,
          })),
          left_out: true,
        },
      });
      expect(
        await screen.findByText(/^The browser started without your flags/),
      ).toBeInTheDocument();
    });

    it("opens on the flag its address names", async () => {
      location.hash = "#flags/unsafely-treat-insecure-origin-as-secure";
      const { host } = fakeHost({
        chosen: undefined,
        configExtensions: [],
        files: files({}),
        flags: structuredClone(FLAGS),
        installed: [],
        media: structuredClone(MEDIA),
        siteData: [],
        sites: structuredClone(SITES),
      });
      try {
        render(<App extensions={hostExtensions(host)} host={host} />);
        expect(
          await screen.findByText("Insecure origins treated as secure"),
        ).toBeInTheDocument();
        expect(screen.queryByText("D3D11on12")).not.toBeInTheDocument();
      } finally {
        location.hash = "";
      }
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

    it("keeps the case of a site's path, which the browser matches", async () => {
      const { host, user } = await openProfiles();
      await user.type(
        await screen.findByRole("textbox", { name: "Add a site" }),
        "GitLab.com/Acme",
      );
      await user.click(screen.getByRole("button", { name: "Add" }));
      await waitFor(() => {
        expect(host.pinned.map(({ site }) => site)).toEqual([
          "gitlab.com/Acme",
        ]);
      });
    });

    it("adds a site to another profile once the one picked is the default", async () => {
      const { host, user } = await openProfiles();
      const work = await profileCard("Work");
      await user.click(work.getByRole("button", { name: "Make default" }));
      host.state.profiles = { ...PROFILES, defaultProfile: "work" };
      host.change();
      await work.findByText("Default");
      await user.type(
        screen.getByRole("textbox", { name: "Add a site" }),
        "example.com",
      );
      await user.click(screen.getByRole("button", { name: "Add" }));
      await waitFor(() => {
        expect(host.pinned).toEqual([
          { profile: "personal", site: "example.com" },
        ]);
      });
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

    it("stays up while the desktop has yet to end a removed profile's switch", async () => {
      const { host } = await openProfiles();
      host.state.overrides = [
        {
          path: ["browser", "profiles", "work", "extensions"],
          value: [],
          written: [UBLOCK],
        },
      ];
      host.change();
      const work = await profileCard("Work");
      await work.findByText("Changed from your config");
      const { work: _removed, ...profiles } = BROWSER.profiles;
      host.state.files = files({
        browser: { ...BROWSER, profiles, sites: {} },
      });
      host.change();
      await act(async () => {
        await host.host.read();
      });
      expect(
        screen.getByRole("heading", { level: 1, name: "Profiles" }),
      ).toBeInTheDocument();
      host.state.overrides = [];
      host.change();
      await waitFor(() => {
        expect(
          screen.queryByText("Changed from your config"),
        ).not.toBeInTheDocument();
      });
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

    it("sets any color from the well as its picker closes", async () => {
      const { host } = await openProfiles();
      const work = await profileCard("Work");
      const well = work.getByLabelText("Work's color, any color");
      fireEvent.input(well, { target: { value: "#2bd96b" } });
      expect(host.writes).toEqual([]);
      // What the browser sends as the picker closes, the focus still here.
      fireEvent.change(well);
      await waitFor(() => {
        expect(written(host.writes).browser.profiles.work?.color).toBe(
          "#2bd96b",
        );
      });
    });

    it("writes only what a change changes, keeping the rest as the file has it", async () => {
      const browser = { ...BROWSER, scriptlet_resources: null };
      const { host, user } = await renderApp("Profiles", {
        config: { browser },
        profiles: PROFILES,
      });
      const work = await profileCard("Work");
      await user.click(work.getByRole("button", { name: "Make default" }));
      await waitFor(() => {
        expect(written(host.writes).browser).toEqual({
          ...browser,
          default_profile: "work",
          sites: {},
        });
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

    it("keeps what is typed while a save is under way", async () => {
      const { host, user } = await renderApp("Advanced");
      await user.click(screen.getByRole("tab", { name: "Shell" }));
      const editor = await screen.findByRole("textbox", { name: SHELL_PATH });
      const { write } = host.host;
      const saving = Promise.withResolvers<void>();
      host.host.write = async (file, text) => {
        await saving.promise;
        await write(file, text);
      };
      fireEvent.change(editor, { target: { value: "one" } });
      await user.click(screen.getByRole("button", { name: "Save" }));
      fireEvent.change(editor, { target: { value: "one two" } });
      saving.resolve();
      await waitFor(() => {
        expect(host.writes).toEqual([{ file: "shell", text: "one" }]);
      });
      await act(async () => {
        await host.host.read();
      });
      expect(editor).toHaveValue("one two");
      expect(screen.getByText("Edited")).toBeInTheDocument();
      expect(
        screen.queryByText(/changed on disk since you started/u),
      ).not.toBeInTheDocument();
    });

    it("keeps an unsaved edit while another page is shown", async () => {
      const { user } = await renderApp("Advanced");
      fireEvent.change(screen.getByRole("textbox", { name: CONFIG_PATH }), {
        target: { value: '{ "mine": 1 }' },
      });
      await user.click(screen.getByRole("button", { name: "Keyboard" }));
      await screen.findByRole("heading", { level: 1, name: "Keyboard" });
      await user.click(screen.getByRole("button", { name: "Advanced" }));
      expect(
        await screen.findByRole("textbox", { name: CONFIG_PATH }),
      ).toHaveValue('{ "mine": 1 }');
    });

    it("shows the file's new text after an edit that was undone", async () => {
      const { host } = await renderApp("Advanced");
      const editor = screen.getByRole("textbox", { name: CONFIG_PATH });
      fireEvent.change(editor, { target: { value: "{} " } });
      fireEvent.change(editor, { target: { value: "{}" } });
      host.state.files = files({ theme: { mode: "light" } });
      host.change();
      await waitFor(() => {
        expect(editor).toHaveValue('{"theme":{"mode":"light"}}');
      });
      expect(screen.getByText("Saved")).toBeInTheDocument();
    });

    it("keeps an edit undone while a save is under way", async () => {
      const { host, user } = await renderApp("Advanced");
      const editor = screen.getByRole("textbox", { name: CONFIG_PATH });
      const { write } = host.host;
      const saving = Promise.withResolvers<void>();
      host.host.write = async (file, text) => {
        await saving.promise;
        await write(file, text);
      };
      fireEvent.change(editor, { target: { value: "{} " } });
      await user.click(screen.getByRole("button", { name: "Save" }));
      fireEvent.change(editor, { target: { value: "{}" } });
      saving.resolve();
      await waitFor(() => {
        expect(host.writes).toEqual([{ file: "config", text: "{} " }]);
      });
      await act(async () => {
        await host.host.read();
      });
      expect(editor).toHaveValue("{}");
      expect(screen.getByText("Edited")).toBeInTheDocument();
    });

    it("still warns of an edit made elsewhere after another tab", async () => {
      const { host, user } = await renderApp("Advanced");
      fireEvent.change(screen.getByRole("textbox", { name: CONFIG_PATH }), {
        target: { value: '{ "mine": 1 }' },
      });
      host.state.files = files({ theme: { mode: "light" } });
      host.change();
      const warning = /changed on disk since you started/u;
      expect(await screen.findByText(warning)).toBeInTheDocument();
      await user.click(screen.getByRole("tab", { name: "Shell" }));
      await screen.findByRole("textbox", { name: SHELL_PATH });
      await user.click(screen.getByRole("tab", { name: "Config" }));
      await screen.findByRole("textbox", { name: CONFIG_PATH });
      expect(screen.getByText(warning)).toBeInTheDocument();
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
