import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";
import type {
  DialogDesktop,
  PortalDialogProps,
} from "@domicile-desktop/manganese-portal-dialog/portal-dialog-props";
import { ShownWindow } from "@domicile-desktop/manganese-portal-dialog/shown-windows";
import type { CastBackend, CastTarget } from "@domicile-desktop/sdk/cast";
import { CastMode, casting } from "@domicile-desktop/sdk/cast";
import type { BrowserWindow } from "@domicile-desktop/sdk/desktop/browser";
import {
  FakeDesktop,
  fakeBrowserWindow,
} from "@domicile-desktop/sdk/fake-desktop";
import type {
  AccessBody,
  AccountBody,
  AgentWindow,
  AppChooserBody,
  BoundShortcut,
  FileChooserBody,
  FrozenDesk,
  LauncherBody,
  PortalRequestBase,
  Printer,
  PrintOptions,
  RecordingBody,
  ScreenCastBody,
} from "@domicile-desktop/sdk/portal";
import {
  Captured,
  Capturing,
  CastSource,
  ColorMode,
  FileChooserMode,
  Inhibited,
  LauncherType,
  Orientation,
  PortalAnswer,
  PortalKind,
  PortalRequest,
  SHELL_APP_ID,
  Sides,
  WallpaperTarget,
} from "@domicile-desktop/sdk/portal";
import type { PreviewedWindow } from "@domicile-desktop/sdk/previewed-window";
import type {
  Listened,
  SystemError,
  VirtualMonitor,
  Watch,
} from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { DisplayProvider } from "@domicile-desktop/sdk-component-library/DisplayProvider";
import type { DisplaySource } from "@domicile-desktop/sdk-component-library/display-source";
import type { Visit } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { ModalDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import {
  SPRINGS,
  springEasing,
} from "@domicile-desktop/sdk-component-library/springs";
import type {
  FakeDesktop as DialogsFakeDesktop,
  Node,
} from "@domicile-desktop/system-apps/fake-desktop";
import {
  fakeDesktop,
  installedApp,
} from "@domicile-desktop/system-apps/fake-desktop";
import { choose } from "@domicile-desktop/test-support/choose";
import { loadEmittedStylesheet } from "@domicile-desktop/test-support/emitted-stylesheet";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { token } from "../styled-system/tokens";
import type { PortalDialogsDesktop } from "./PortalDialogs";
import { PortalDialogs } from "./PortalDialogs";

/**
 * Adds the component library's prebuilt stylesheet, then the dialogs', in the
 * order `PortalDialogs` loads them, for the enclosing `describe`.
 */
const loadStylesheets = () => {
  loadEmittedStylesheet(
    document,
    new URL(
      "../../../../../platform/sdk/component-library/styled-system/styles.css",
      import.meta.url,
    ),
  );
  loadEmittedStylesheet(
    document,
    new URL("../styled-system/styles.css", import.meta.url),
  );
};

const directoryWatches: Promise<Result<"stopped", SystemError>>[] = [];

afterEach(async () => {
  cleanup();
  await Promise.all(directoryWatches.splice(0));
});

/** `fake` with captures that never draw, for dialogs that preview nothing. */
const dialogDesktop = (fake: DialogsFakeDesktop): DialogDesktop => ({
  ...fake,
  capture: {
    preview: () =>
      new Promise(() => {
        /* never drawn */
      }),
  },
  files: { ...fake.files, watch: directoryWatch },
});

/**
 * A desktop that pushes portal requests and records answers. Its
 * calls go to the `fakeDesktop` each test passes to `with`.
 */
class FakeHost {
  readonly fake = new FakeDesktop();
  readonly domicile = this.fake.domicile;

  /** The desktop, its files and previews from `dialogs`. */
  with(dialogs: () => DialogDesktop): PortalDialogsDesktop {
    return { ...this.domicile, ...dialogs() };
  }

  /** Every answer the dialogs gave, after its request's id. */
  get answers(): [id: number, answer: PortalAnswer][] {
    return this.fake.calls.flatMap((call) =>
      call[0] === "portals.answer" ? [[call[1], call[2]]] : [],
    );
  }

  /** The other calls made of portals, on sessions and held chords. */
  get sessionCalls() {
    return this.fake.calls.filter(
      ([name]) => name.startsWith("portals.") && name !== "portals.answer",
    );
  }

  push(
    requests: readonly PortalRequest[],
    capturing: readonly Capturing[] = [],
    boundShortcuts: readonly BoundShortcut[] = [],
  ): void {
    act(() => {
      this.fake.set({ portals: { boundShortcuts, capturing, requests } });
    });
  }
}

/** An `<app>` showing `appId`'s window, in the page until removed. */
const askingWindow = (appId: string): Element => {
  const app = document.createElement("app");
  app.setAttribute("app-id", appId);
  document.body.append(app);
  return app;
};

/** What every request `id` from `appId` carries. */
const from = (appId: string, id: number): PortalRequestBase => ({
  appId,
  id,
  parentAppId: undefined,
});

const access = (id: number, body: Partial<AccessBody> = {}) =>
  PortalRequest.Access(from("org.example.App", id), {
    body: "It will see you.",
    denyLabel: undefined,
    destructive: false,
    grantLabel: undefined,
    subtitle: "Example wants the camera",
    title: "Use the camera?",
    ...body,
  });

/** An application that runs and is drawn by `icon`. */
const entry = (id: string, name: string, icon: string) =>
  installedApp(`${id}.desktop`, name, { command: [icon], icon });

/**
 * A desktop with a document viewer and a browser installed, the browser the
 * default for PDFs, and `tree` besides.
 */
const desktop =
  (tree: Readonly<Record<string, Node>> = {}) =>
  () =>
    dialogDesktop(
      fakeDesktop(tree, undefined, undefined, {
        defaults: { "application/pdf": ["firefox.desktop"] },
        icons: { firefox: "data:image/svg+xml;base64,PHN2Zy8+" },
        installed: [
          entry("firefox", "Firefox", "firefox"),
          entry("org.gnome.Evince", "Document Viewer", "evince"),
        ],
      }),
    );

/**
 * A desktop that previews window `app-3` and browser window `2`, each as a
 * `data:` URL naming it, and no other window.
 */
const previewing = () => () => ({
  ...desktop()(),
  capture: {
    preview: (window: PreviewedWindow): Promise<Result<string, SystemError>> =>
      Promise.resolve(
        window.id === "app-3" || window.id === "2"
          ? Ok(`data:image/png;base64,${window.id}`)
          : Err({ kind: SystemErrorKind.NotFound, message: window.id }),
      ),
  },
});

const chooser = (id: number, body: Partial<AppChooserBody> = {}) =>
  PortalRequest.AppChooser(from("org.example.App", id), {
    choices: ["org.gnome.Evince", "firefox"],
    contentType: "application/pdf",
    filename: "report.pdf",
    lastChoice: undefined,
    uri: undefined,
    ...body,
  });

/** A desktop with a small home for the file chooser to list. */
const home = () =>
  desktop({
    "/home/me/Documents/report.pdf": "",
    "/home/me/notes.txt": "",
    "/home/me/photo.png": "",
  });

const fileChooser = (id: number, body: Partial<FileChooserBody> = {}) =>
  PortalRequest.FileChooser(from("org.example.Editor", id), {
    acceptLabel: undefined,
    choices: [],
    currentFilter: undefined,
    currentFolder: undefined,
    currentName: undefined,
    directory: false,
    files: [],
    filters: [],
    home: "/home/me",
    mode: FileChooserMode.Open,
    multiple: false,
    title: "Open Notes",
    ...body,
  });

/** Lets the picker's listings resolve. */
const listed = () => act(() => Promise.resolve());

/** Lets the applications' desktop entries be read. */
const named = () =>
  act(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, 0);
      }),
  );

const POINTING = { keyboard: true, pointer: true, touchscreen: false };

const remoteDesktop = (id: number, clipboard: boolean) =>
  PortalRequest.RemoteDesktop(from("org.example.Remote", id), {
    clipboard,
    devices: POINTING,
  });

/** The session a {@link remoteDesktop} starts. */
const controlling = (id: number, clipboard: boolean) =>
  Capturing.RemoteDesktop(
    { appId: "org.example.Remote", id },
    { clipboard, devices: POINTING },
  );

const inputCapture = (id: number) =>
  PortalRequest.InputCapture(from("org.example.Barrier", id), {
    devices: POINTING,
  });

/** The session an {@link inputCapture} starts. */
const takingInput = (id: number, appId = "org.example.Barrier") =>
  Capturing.InputCapture({ appId, id }, { devices: POINTING });

const account = (id: number, body: Partial<AccountBody> = {}) =>
  PortalRequest.Account(from("org.example.Mail", id), {
    image: undefined,
    name: "Ada Lovelace",
    reason: "To sign you in",
    ...body,
  });

const shortcuts = (id: number) =>
  PortalRequest.GlobalShortcuts(from("org.example.App", id), {
    shortcuts: [
      { description: "Push to talk", id: "talk", trigger: "CTRL+ALT+t" },
      { description: "Mute", id: "mute", trigger: undefined },
      { description: "Deafen", id: "deafen", trigger: "Alt+Meta+d" },
    ],
    taken: [{ appId: "org.example.Other", chord: "Ctrl+Alt+t" }],
  });

const wallpaper = (id: number) =>
  PortalRequest.Wallpaper(from("org.example.Photos", id), {
    path: "/home/u/sky.jpg",
    setOn: WallpaperTarget.Both,
  });

/** A desktop holding the picture `wallpaper` names. */
const withPicture = desktop({ "/home/u/sky.jpg": "sky" });
const A4 = { label: "A4 (210 × 297 mm)", name: "iso_a4_210x297mm" };
const LETTER = { label: "Letter (8.5 × 11 in)", name: "na_letter_8.5x11in" };

/** One copy of every page, as the printer prints by default. */
const ONE_COPY: PrintOptions = {
  colorMode: undefined,
  copies: 1,
  media: undefined,
  orientation: undefined,
  pages: [],
  quality: undefined,
  sides: undefined,
};

const printer = (
  name: string,
  initial: Partial<PrintOptions> = {},
): Printer => ({
  colorModes: [ColorMode.Color, ColorMode.Monochrome],
  copiesMax: 9,
  description: `${name} printer`,
  initial: { ...ONE_COPY, media: A4.name, ...initial },
  media: [A4, LETTER],
  name,
  orientations: [Orientation.Portrait, Orientation.Landscape],
  pageRanges: true,
  qualities: [],
  sides: [Sides.OneSided, Sides.TwoSidedLongEdge],
});

const pdf: Printer = {
  colorModes: [],
  copiesMax: 1,
  description: "Save to PDF",
  initial: {
    ...ONE_COPY,
    media: LETTER.name,
    orientation: Orientation.Portrait,
  },
  media: [LETTER, A4],
  name: "pdf",
  orientations: [Orientation.Portrait, Orientation.Landscape],
  pageRanges: true,
  qualities: [],
  sides: [],
};

const print = (
  id: number,
  printers: readonly Printer[],
  start = "office",
  title = "Report",
) =>
  PortalRequest.Print(from("org.example.Editor", id), {
    acceptLabel: "Print it",
    home: "/home/me",
    pdf,
    printer: start,
    printers,
    title,
  });

const launcher = (id: number, body: Partial<LauncherBody> = {}) =>
  PortalRequest.DynamicLauncher(from("org.example.Browser", id), {
    editableName: true,
    icon: "data:image/png;base64,iVBORw==",
    launcherType: LauncherType.Webapp,
    name: "Mail",
    target: "https://mail.example.com",
    ...body,
  });

const usb = (id: number) =>
  PortalRequest.Usb(from("org.example.Keys", id), {
    devices: [
      {
        id: "dev-1",
        product: "YubiKey 5",
        vendor: "Yubico.com",
        writable: true,
      },
      { id: "dev-2", product: undefined, vendor: undefined, writable: false },
    ],
  });

const NOTES = CastSource.Window({
  appId: "firefox",
  id: "app-3",
  title: "Notes",
});
const UNTITLED = CastSource.Window({ appId: "", id: "app-4", title: "" });
const WINDOWS = [NOTES, UNTITLED];

const SECOND_SCREEN = CastSource.Monitor({
  description: "",
  name: "drm-2",
  size: [1280, 800],
});
const MONITORS = [
  CastSource.Monitor({
    description: "Dell Inc. DELL U3219Q",
    name: "drm-1",
    size: [1920, 1080],
  }),
  SECOND_SCREEN,
];

const screenCast = (
  multiple = false,
  sources: readonly CastSource[] = WINDOWS,
  region = false,
  more: Partial<ScreenCastBody> = {},
) =>
  PortalRequest.ScreenCast(from("us.zoom.Zoom", 5), {
    browserWindows: false,
    desk: undefined,
    multiple,
    region,
    sources,
    ...more,
  });

/**
 * A 300x100 frozen desk with two monitors and one window: the desktop from
 * (-10, 0) to (140, 50), at two frame pixels a CSS pixel.
 */
const FROZEN: FrozenDesk = {
  desk: { position: [-10, 0], size: [150, 50] },
  frame: "data:image/png;base64,AA==",
  height: 100,
  monitors: [
    {
      area: { height: 100, width: 200, x: 0, y: 0 },
      description: "BOE NE135A1M-NY1",
      name: "drm-2785430483108608",
    },
    {
      area: { height: 100, width: 100, x: 200, y: 0 },
      description: "",
      name: "HDMI-A-1",
    },
  ],
  width: 300,
  windows: [{ appId: "kitty", id: "app-3", title: "~/src" }],
};

const screenshot = (id: number) =>
  PortalRequest.Screenshot(from("org.example.Shooter", id), FROZEN);

const pickColor = (id: number) =>
  PortalRequest.PickColor(from("org.example.Shooter", id), FROZEN);

/**
 * An element of `tag` named by `attribute`, drawn at `box` in the page, as
 * an `<app>` or a `<webview>` is.
 */
const drawn = (
  tag: "app" | "webview",
  attribute: ["app-id" | "window", string] | undefined,
  box: DOMRectInit,
): HTMLElement => {
  const element =
    tag === "app"
      ? document.createElement("app")
      : document.createElement("webview");
  if (attribute?.[0] === "app-id") {
    element.setAttribute("app-id", attribute[1]);
  } else if (attribute?.[0] === "window") {
    element.setAttribute("window", attribute[1]);
  }
  element.getBoundingClientRect = () => DOMRect.fromRect(box);
  document.body.append(element);
  return element;
};

/** Browser window `id`'s `<webview>`, showing a page whose icon is `favicon`. */
const iconed = (id: string, favicon: string): HTMLElement => {
  const element = drawn("webview", ["window", id], {
    height: 0,
    width: 0,
    x: 0,
    y: 0,
  });
  Object.defineProperty(element, "favicon", { value: favicon });
  return element;
};

/** Browser window `id`, titled `title`, as the engine lists it. */
const browserWindow = (id: string, title: string): BrowserWindow =>
  fakeBrowserWindow(id, "https://example.com", { profile: "default", title });

/** Draws `element` 150x50 at (10, 20), as layout would. */
/** The radios in the group named `group`, which `names` name in order. */
const radiosNamed = (group: string, names: readonly string[]) => {
  const within_ = within(screen.getByRole("group", { name: group }));
  return {
    actual: within_.getAllByRole("radio"),
    expected: names.map((name) => within_.getByRole("radio", { name })),
  };
};

const drawnAtHalfSize = (element: HTMLElement): HTMLElement => {
  element.getBoundingClientRect = () =>
    DOMRect.fromRect({ height: 50, width: 150, x: 10, y: 20 });
  return element;
};

/** Drags from `from` to `to` over the whole page, selecting on screen. */
const dragOnScreen = (
  from: readonly [number, number],
  to: readonly [number, number],
): void => {
  const page = screen.getByRole("application", {
    name: "Drag to select an area",
  });
  fireEvent.pointerDown(page, { clientX: from[0], clientY: from[1] });
  fireEvent.pointerMove(page, { clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(page, { clientX: to[0], clientY: to[1] });
};

/**
 * A browser window's `<webview>`, focused as when its page has the keyboard.
 * Keys sent to a focused page never reach the document.
 */
/** Ends `element`'s transition of `propertyName`. */
const transitionEnd = (element: Element, propertyName: string): void => {
  const event = new Event("transitionend", { bubbles: true });
  Object.defineProperty(event, "propertyName", { value: propertyName });
  fireEvent(element, event);
};

const focusedPage = (): HTMLElement => {
  const page = document.createElement("webview");
  page.tabIndex = -1;
  document.body.append(page);
  page.focus();
  return page;
};

/** The selected area's handle at `corner`, which has no role to find it by. */
const cornerOf = (corner: string): HTMLElement => {
  const handle = document.querySelector<HTMLElement>(
    `[data-corner='${corner}']`,
  );
  if (handle === null) {
    throw new Error(`no ${corner} corner`);
  } else {
    return handle;
  }
};

/** Loads `preview` as a 200x100 frame, as the browser would decode it. */
const loaded200x100 = (preview: HTMLElement): void => {
  Object.defineProperty(preview, "naturalWidth", { value: 200 });
  Object.defineProperty(preview, "naturalHeight", { value: 100 });
  fireEvent.load(preview);
};

describe("PortalDialogs", () => {
  describe("rendering", () => {
    it("draws nothing while no application asks", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([]);

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("asks an access question naming the application", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([access(1)]);

      expect(screen.getByRole("dialog")).toHaveTextContent("Use the camera?");
      expect(screen.getByText("App asks")).toBeInTheDocument();
      expect(screen.getByText("It will see you.")).toBeInTheDocument();
      // The subtitle mostly restates the title; it shows only without a body.
      expect(
        screen.queryByText("Example wants the camera"),
      ).not.toBeInTheDocument();
    });

    it("springs from the window that asked", () => {
      const asking = askingWindow("app-3");
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([{ ...access(1), parentAppId: "app-3" }]);

      expect(screen.getByRole("dialog")).toHaveAttribute("data-origin");
      asking.remove();
    });

    it("grows in place when no window it can see asked", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([{ ...access(1), parentAppId: "app-3" }]);

      expect(screen.getByRole("dialog")).not.toHaveAttribute("data-origin");
    });

    it("explains with the subtitle when there is no body", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([access(1, { body: "" })]);

      expect(screen.getByText("Example wants the camera")).toBeInTheDocument();
    });

    it("draws the yes in the accent", () => {
      const accent = render(<Button variant="accent">Allow</Button>);
      const accented = within(accent.container).getByRole("button").className;
      accent.unmount();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([access(1)]);

      expect(screen.getByRole("button", { name: "Allow" }).className).toBe(
        accented,
      );
    });

    it("uses the labels the application offers", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([access(1, { denyLabel: "Never", grantLabel: "Sure" })]);

      expect(screen.getByRole("button", { name: "Sure" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Never" })).toBeInTheDocument();
    });

    it("marks a destructive question's yes as dangerous", () => {
      const danger = render(<Button variant="danger">Shut down</Button>);
      const dangerous = within(danger.container).getByRole("button").className;
      danger.unmount();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([access(1, { destructive: true, grantLabel: "Shut down" })]);

      expect(screen.getByRole("button", { name: "Shut down" }).className).toBe(
        dangerous,
      );
    });

    it("asks the shell's own question without naming an asker", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([{ ...access(1), appId: SHELL_APP_ID }]);

      expect(screen.queryByText(/asks$/)).not.toBeInTheDocument();
    });

    it("asks to share the user's name and picture, naming the application and its reason", async () => {
      const host = new FakeHost();
      render(
        <PortalDialogs
          domicile={host.with(desktop({ "/home/ada/me.png": "png" }))}
        />,
      );
      host.push([
        account(1, {
          image: "/home/ada/me.png",
          name: "Ada Lovelace",
          reason: "To sign you in",
        }),
      ]);

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Share your name and picture?",
      );
      expect(screen.getByText("Mail asks")).toBeInTheDocument();
      expect(screen.getByText("To sign you in")).toBeInTheDocument();
      expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
      expect(
        (await screen.findByRole("img", { name: "Ada Lovelace" })).getAttribute(
          "src",
        ),
      ).toStartWith("blob:");
    });

    it("asks to share the user's name without a reason or picture", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([account(1, { name: "Ada Lovelace" })]);

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Share your name and picture?",
      );
      expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
    });

    it("names an application it cannot identify", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([{ ...access(1), appId: "" }]);

      expect(screen.getByText("An application asks")).toBeInTheDocument();
    });

    it("names the application by its desktop entry", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([{ ...access(1), appId: "firefox" }]);

      expect(await screen.findByText("Firefox asks")).toBeInTheDocument();
    });

    it("puts the dialog over the screen it is given", () => {
      const host = new FakeHost();
      render(
        <DisplayProvider source={TWO_SCREENS}>
          <PortalDialogs domicile={host.domicile} screen="right" />
        </DisplayProvider>,
      );
      host.push([access(1)]);

      expect(screen.getByRole("dialog").parentElement?.style.left).toBe(
        "1920px",
      );
    });

    it("offers each choice by name and icon, the default picked", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([chooser(1)]);

      expect(
        screen.getByRole("dialog", {
          name: "Choose an app to open report.pdf",
        }),
      ).toHaveTextContent("App asks");
      const firefox = await screen.findByRole("option", { name: "Firefox" });
      expect(firefox).toHaveAttribute("aria-selected", "true");
      expect(
        screen.getByRole("option", { name: "Document Viewer" }),
      ).toHaveAttribute("aria-selected", "false");
      expect(firefox.querySelector("img")?.getAttribute("src")).toStartWith(
        "data:image/svg+xml",
      );
    });

    it("picks the last choice over the default", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([chooser(1, { lastChoice: "org.gnome.Evince" })]);

      expect(
        await screen.findByRole("option", { name: "Document Viewer" }),
      ).toHaveAttribute("aria-selected", "true");
    });

    it("names a choice with no desktop entry by its id, and a URI", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([
        chooser(1, {
          choices: ["org.example.Gone"],
          contentType: undefined,
          filename: undefined,
          uri: "https://example.com/",
        }),
      ]);

      const dialog = await screen.findByRole("dialog", { name: "Open Gone?" });
      expect(dialog).toHaveTextContent("Opens this link in Gone.");
      expect(dialog).toHaveTextContent("https://example.com/");
    });

    it("shows the one application's icon by its name", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([chooser(1, { choices: ["firefox"] })]);

      const dialog = await screen.findByRole("dialog", {
        name: "Open Firefox?",
      });
      expect(dialog.querySelector("img")?.getAttribute("src")).toStartWith(
        "data:image/svg+xml",
      );
    });

    it("shows choices the application adds while it is up", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([chooser(1, { choices: ["org.gnome.Evince"] })]);
      await screen.findByRole("dialog", { name: "Open Document Viewer?" });
      host.push([chooser(1)]);

      expect(
        await screen.findByRole("option", { name: "Firefox" }),
      ).toBeInTheDocument();
    });

    it("reviews each shortcut an application asks for", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([shortcuts(5)]);

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "App wants shortcuts that work in any window",
      );
      expect(screen.getByRole("textbox", { name: "Push to talk" })).toHaveValue(
        "CTRL+ALT+t",
      );
      expect(screen.getByRole("textbox", { name: "Mute" })).toHaveValue("");
    });

    it("flags a chord the shell or another application holds", () => {
      const host = new FakeHost();
      render(
        <PortalDialogs domicile={host.domicile} shellChords={["Meta+Alt+d"]} />,
      );
      host.push([shortcuts(5)]);

      expect(screen.getByText("Other uses this chord")).toBeInTheDocument();
      expect(
        screen.getByText("The desktop uses this chord"),
      ).toBeInTheDocument();
    });

    it("will not bind a trigger that is not a chord", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([shortcuts(5)]);
      await userEvent.type(
        screen.getByRole("textbox", { name: "Mute" }),
        "Hyper+m",
      );

      expect(screen.getByRole("button", { name: "Bind" })).toBeDisabled();
    });

    it("previews a wallpaper, naming the application and where it goes", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(withPicture)} />);
      host.push([wallpaper(1)]);
      await act(() => Promise.resolve());

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Photos wants to change the wallpaper",
      );
      expect(screen.getByText("Desktop and lock screen")).toBeInTheDocument();
      expect(
        screen
          .getByRole("img", { name: "The new wallpaper" })
          .getAttribute("src"),
      ).toStartWith("blob:");
    });

    it("shows a launcher's icon, name and address", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([launcher(1)]);
      await named();

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Browser wants to add an app",
      );
      expect(screen.getByLabelText("Name")).toHaveValue("Mail");
      expect(screen.getByText("https://mail.example.com")).toBeInTheDocument();
      expect(
        screen.getByRole("img", { name: "App icon" }).getAttribute("src"),
      ).toBe("data:image/png;base64,iVBORw==");
    });

    it("keeps a launcher's name when it may not be changed", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([launcher(1, { editableName: false })]);
      await named();

      expect(screen.getByLabelText("Name")).toHaveAttribute("readonly");
    });

    it("lists the USB devices an application asks for", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([usb(1)]);
      await named();

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Keys wants to use USB devices",
      );
      expect(screen.getByText("Yubico.com YubiKey 5")).toBeInTheDocument();
      expect(screen.getByText("Unknown device")).toBeInTheDocument();
      expect(screen.getByText("Read and write")).toBeInTheDocument();
      expect(screen.getByText("Read only")).toBeInTheDocument();
    });

    it("stacks a screenshot over the dialog before it, to shoot that dialog", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([chooser(1)]);
      await named();
      host.push([chooser(1), screenshot(2)]);
      await named();

      expect(
        screen
          .getAllByRole("dialog", { hidden: true })
          .map((dialog) => dialog.textContent),
      ).toEqual([
        expect.stringContaining("report.pdf"),
        expect.stringContaining("Take a screenshot"),
      ]);
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(host.answers).toEqual([
        [
          2,
          PortalAnswer.Screenshot(
            { height: 100, width: 300, x: 0, y: 0 },
            false,
          ),
        ],
      ]);
      host.push([chooser(1)]);
      await waitFor(() => {
        expect(screen.getByRole("dialog")).toHaveTextContent("report.pdf");
      });
    });

    it.each([
      ["color pick", pickColor(2)],
      ["screen cast", { ...screenCast(), id: 2 }],
    ])("stacks a %s over the dialog before it", async (_, capture) => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([chooser(1)]);
      await named();
      host.push([chooser(1), capture]);
      await named();

      expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(2);
      expect(screen.getByRole("dialog")).not.toHaveTextContent("report.pdf");
    });

    it("holds a dialog asked for after a screenshot until it is answered", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenshot(1), access(2)]);

      expect(
        screen.getAllByRole("dialog").map((dialog) => dialog.textContent),
      ).toEqual([expect.stringContaining("Take a screenshot")]);
    });

    it("goes away when the request does", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([access(1)]);
      host.push([]);

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
    });

    it("animates out as the request goes", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([access(1)]);
      host.push([]);

      expect(screen.getByRole("dialog", { hidden: true })).toHaveAttribute(
        "data-closed",
      );
      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { hidden: true }),
        ).not.toBeInTheDocument();
      });
    });

    it("holds the keyboard while one is up, and lets it go after", async () => {
      // The window that asked would otherwise be sent every key typed.
      const holds: string[] = [];
      const holdKeyboard = () => {
        holds.push("held");
        return () => {
          holds.push("released");
        };
      };
      const host = new FakeHost();
      render(
        <PortalDialogs domicile={host.domicile} holdKeyboard={holdKeyboard} />,
      );
      expect(holds).toEqual([]);

      host.push([access(1)]);
      await screen.findByRole("dialog");
      expect(holds).toEqual(["held"]);

      host.push([]);
      await waitFor(() => {
        expect(holds).toEqual(["held", "released"]);
      });
    });
  });

  describe("across the monitors", () => {
    /** A desk of two monitors, with the keyboard on `focused`. */
    const TwoScreens = ({
      host,
      ...props
    }: {
      domicile?: PortalDialogsDesktop;
      host: FakeHost;
      holdKeyboard?: () => () => void;
      screen: string;
      visit?: Visit;
    }) => (
      <DisplayProvider source={TWO_SCREENS}>
        <PortalDialogs domicile={host.domicile} {...props} />
      </DisplayProvider>
    );
    const dimmed = () =>
      document.querySelector<HTMLElement>("[data-backdrop]")?.style.left;

    it("stays on the one it opened on, letting go of the keyboard while the user is on another", () => {
      const holds: string[] = [];
      const holdKeyboard = () => {
        holds.push("held");
        return () => {
          holds.push("released");
        };
      };
      const host = new FakeHost();
      const { rerender } = render(
        <TwoScreens holdKeyboard={holdKeyboard} host={host} screen="right" />,
      );
      host.push([access(1)]);
      rerender(
        <TwoScreens
          holdKeyboard={holdKeyboard}
          host={host}
          screen="left"
          visit={{ screen: "left", takesDialogs: false }}
        />,
      );

      expect(screen.getByRole("dialog").parentElement?.style.left).toBe(
        "1920px",
      );
      expect(dimmed()).toBe("1920px");
      expect(holds).toEqual(["held", "released"]);
    });

    it("keeps a file chooser on its own too, until it is pressed again", async () => {
      const holds: string[] = [];
      const holdKeyboard = () => {
        holds.push("held");
        return () => {
          holds.push("released");
        };
      };
      const host = new FakeHost();
      const desk = { domicile: host.with(home()), holdKeyboard, host };
      const { rerender } = render(<TwoScreens {...desk} screen="right" />);
      host.push([fileChooser(1)]);
      await listed();
      // The picker's box alone, without base-ui's clear sheet over the page.
      expect(
        screen
          .getAllByRole("presentation", { hidden: true })
          .map(({ style }) => style.left),
      ).toEqual(["1920px"]);

      rerender(
        <TwoScreens
          {...desk}
          screen="left"
          visit={{ screen: "left", takesDialogs: false }}
        />,
      );
      expect(holds).toEqual(["held", "released"]);

      fireEvent.pointerDown(screen.getByRole("dialog"));
      expect(holds).toEqual(["held", "released", "held"]);
    });

    it("dims them all to pick what to screenshot", () => {
      const host = new FakeHost();
      render(<TwoScreens host={host} screen="right" />);
      host.push([screenshot(1)]);

      expect(screen.getByRole("dialog").parentElement?.style.left).toBe(
        "1920px",
      );
      expect(dimmed()).toBe("");
    });
  });

  describe("file chooser", () => {
    it("asks for files under the application's title, in its folder", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([
        fileChooser(1, {
          acceptLabel: "Attach",
          currentFolder: "/home/me/Documents",
        }),
      ]);
      await listed();

      expect(
        screen.getByRole("dialog", { name: "Open Notes" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("option", { name: "report.pdf" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Attach" }),
      ).toBeInTheDocument();
    });

    it("gives the keyboard to the name when saving", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([
        fileChooser(1, {
          currentName: "notes.txt",
          mode: FileChooserMode.Save,
        }),
      ]);
      await listed();

      expect(screen.getByRole("combobox", { name: "Name" })).toHaveFocus();
    });

    it("answers with the file chosen, the filter and each choice", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([
        fileChooser(1, {
          choices: [
            {
              id: "encoding",
              initial: "utf8",
              label: "Encoding",
              options: [
                { id: "utf8", label: "UTF-8" },
                { id: "latin1", label: "Latin-1" },
              ],
            },
            {
              id: "readonly",
              initial: "false",
              label: "Read only",
              options: [],
            },
          ],
          currentFilter: 1,
          filters: [
            { extensions: ["png"], name: "Images" },
            { extensions: ["txt"], name: "Text" },
          ],
        }),
      ]);
      await listed();
      await choose(userEvent, "Read only", "Yes");
      await choose(userEvent, "Encoding", "Latin-1");
      await userEvent.dblClick(
        screen.getByRole("option", { name: "notes.txt" }),
      );

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.FileChooser({
            choices: new Map([
              ["encoding", "latin1"],
              ["readonly", "true"],
            ]),
            currentFilter: 1,
            paths: ["/home/me/notes.txt"],
          }),
        ],
      ]);
    });

    // The application words the title and the button.
    it("names the application that asks for a file", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([fileChooser(1, { title: "Unlock your keyring" })]);
      await listed();

      expect(screen.getByText("Editor asks")).toBeInTheDocument();
    });

    it("opens several files", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([fileChooser(1, { multiple: true })]);
      await listed();

      expect(
        screen.getByRole("listbox", { name: "Contents of ~" }),
      ).toHaveAttribute("aria-multiselectable", "true");
    });

    it("chooses a folder", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([fileChooser(1, { directory: true })]);
      await listed();
      await userEvent.click(screen.getByRole("button", { name: "Choose" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.FileChooser({
            choices: new Map(),
            currentFilter: undefined,
            paths: ["/home/me"],
          }),
        ],
      ]);
    });

    it("saves under the name suggested", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([
        fileChooser(1, {
          currentName: "draft.txt",
          mode: FileChooserMode.Save,
        }),
      ]);
      await listed();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.FileChooser({
            choices: new Map(),
            currentFilter: undefined,
            paths: ["/home/me/draft.txt"],
          }),
        ],
      ]);
    });

    it("saves several files into the folder chosen", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([
        fileChooser(1, {
          files: ["a.txt", "b.txt"],
          mode: FileChooserMode.SaveFiles,
        }),
      ]);
      await listed();

      // The names can be cut short.
      expect(screen.getByText("Saves a.txt, b.txt")).toHaveAttribute(
        "title",
        "a.txt, b.txt",
      );
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
      await userEvent.keyboard("{Enter}");
      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.FileChooser({
            choices: new Map(),
            currentFilter: undefined,
            paths: ["/home/me"],
          }),
        ],
      ]);
    });

    it("cancels", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([fileChooser(1)]);
      await listed();
      await userEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Cancel",
        }),
      );

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });

    it("goes over the screen of the window that asked", async () => {
      const host = new FakeHost();
      render(
        <DisplayProvider source={TWO_SCREENS}>
          <PortalDialogs
            domicile={host.with(home())}
            screen="left"
            screenOf={(appId) => (appId === "app-3" ? "right" : undefined)}
          />
        </DisplayProvider>,
      );
      host.push([{ ...fileChooser(1), parentAppId: "app-3" }]);
      await listed();

      expect(screen.getByRole("dialog").parentElement?.style.left).toBe(
        "1920px",
      );
    });

    it("springs from the window that asked", async () => {
      const asking = askingWindow("app-3");
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([{ ...fileChooser(1), parentAppId: "app-3" }]);
      await listed();

      expect(screen.getByRole("dialog").parentElement).toHaveAttribute(
        "data-origin",
      );
      asking.remove();
    });
  });

  // Like every other portal dialog: over every window, which stack above
  // `z-index: auto`, and alone in the accessibility tree.
  describe("file pickers are modal", () => {
    loadStylesheets();

    /** The `z-index` of the box around the file picker. */
    const pickerDepth = () =>
      globalThis.getComputedStyle(
        screen.getByRole("dialog").parentElement as HTMLElement,
      ).zIndex;

    it("draws a file chooser over the windows, alone", async () => {
      const host = new FakeHost();
      render(
        <>
          <Button>Behind</Button>
          <PortalDialogs domicile={host.with(home())} />
        </>,
      );
      host.push([fileChooser(1)]);
      await listed();

      expect(pickerDepth()).toBe(token("zIndex.modal"));
      expect(screen.queryByRole("button", { name: "Behind" })).toBeNull();
    });

    it("draws a print's save picker over the windows, alone", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(
        <>
          <Button>Behind</Button>
          <PortalDialogs domicile={host.with(home())} />
        </>,
      );
      host.push([print(1, [])]);
      await user.click(screen.getByRole("button", { name: "Save…" }));
      await listed();

      expect(pickerDepth()).toBe(token("zIndex.modal"));
      expect(screen.queryByRole("button", { name: "Behind" })).toBeNull();
    });
  });

  describe("answers", () => {
    it("allows", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([access(1)]);
      await userEvent.click(screen.getByRole("button", { name: "Allow" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Access()]]);
    });

    it("denies", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([access(1)]);
      await userEvent.click(screen.getByRole("button", { name: "Deny" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });

    it("starts on Deny, and the arrow keys move focus without answering", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([access(1)]);
      const deny = await screen.findByRole("button", { name: "Deny" });
      await waitFor(() => {
        expect(deny).toHaveFocus();
      });
      await userEvent.keyboard("{ArrowRight}");

      expect(screen.getByRole("button", { name: "Allow" })).toHaveFocus();
      expect(host.answers).toEqual([]);
    });

    it("shares the user's name", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([account(1)]);
      await userEvent.click(screen.getByRole("button", { name: "Share" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Access()]]);
    });

    it("keeps the user's name", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([account(1)]);
      await userEvent.click(
        screen.getByRole("button", { name: "Don't share" }),
      );

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });

    it("cancels on Escape", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([access(1)]);
      await userEvent.keyboard("{Escape}");

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });

    it("opens the picked application", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([chooser(1)]);
      await screen.findByRole("option", { name: "Firefox" });
      await userEvent.click(screen.getByRole("button", { name: "Open" }));

      expect(host.answers).toEqual([[1, PortalAnswer.AppChooser("firefox")]]);
    });

    it("moves the pick a page with Page Up", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([chooser(1)]);
      await screen.findByRole("option", { name: "Firefox" });
      await userEvent.keyboard("{PageUp}{Enter}");

      expect(host.answers).toEqual([
        [1, PortalAnswer.AppChooser("org.gnome.Evince")],
      ]);
    });

    it("moves the pick with the arrows and opens it with Enter", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([chooser(1)]);
      await screen.findByRole("option", { name: "Firefox" });
      await userEvent.keyboard("{ArrowUp}{Enter}");

      expect(host.answers).toEqual([
        [1, PortalAnswer.AppChooser("org.gnome.Evince")],
      ]);
    });

    it("opens an application double-clicked", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([chooser(1)]);
      await userEvent.dblClick(
        await screen.findByRole("option", { name: "Document Viewer" }),
      );

      expect(host.answers).toEqual([
        [1, PortalAnswer.AppChooser("org.gnome.Evince")],
      ]);
    });

    it("cancels a choice", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([chooser(1)]);
      await screen.findByRole("option", { name: "Firefox" });
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });

    it("leaves an inhibitor alone and asks what comes after it", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([
        PortalRequest.Inhibit(from("org.example.Editor", 5), {
          reason: undefined,
          what: [Inhibited.Logout],
        }),
        access(6),
      ]);
      await named();

      expect(host.answers).toEqual([]);
      expect(screen.getByRole("dialog")).toHaveTextContent("Use the camera?");
    });

    it("binds the chords the user accepts, changes and clears", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([shortcuts(5)]);
      await userEvent.clear(screen.getByRole("textbox", { name: "Mute" }));
      await userEvent.type(
        screen.getByRole("textbox", { name: "Mute" }),
        "shift+ctrl+m",
      );
      await userEvent.clear(screen.getByRole("textbox", { name: "Deafen" }));
      await userEvent.click(screen.getByRole("button", { name: "Bind" }));

      expect(host.answers).toEqual([
        [
          5,
          PortalAnswer.GlobalShortcuts([
            { id: "talk", trigger: "Ctrl+Alt+t" },
            { id: "mute", trigger: "Ctrl+Shift+m" },
            { id: "deafen", trigger: undefined },
          ]),
        ],
      ]);
    });

    it("clears every chord when declined, so the choice is kept", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([shortcuts(5)]);
      await userEvent.click(screen.getByRole("button", { name: "Decline" }));

      expect(host.answers).toEqual([
        [
          5,
          PortalAnswer.GlobalShortcuts([
            { id: "talk", trigger: undefined },
            { id: "mute", trigger: undefined },
            { id: "deafen", trigger: undefined },
          ]),
        ],
      ]);
    });

    it("binds nothing when dismissed", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([shortcuts(5)]);
      await userEvent.keyboard("{Escape}");

      expect(host.answers).toEqual([[5, PortalAnswer.Canceled()]]);
    });

    it("reports a press of a chord an application holds", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push(
        [],
        [],
        [{ appId: "org.example.App", chord: "Ctrl+Alt+t", id: 3 }],
      );
      act(() => {
        host.fake.press("Ctrl+Alt+t");
      });

      expect(host.sessionCalls).toEqual([
        ["portals.fireShortcut", 3, "pressed"],
      ]);
    });

    it("sets a wallpaper", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(withPicture)} />);
      host.push([wallpaper(1)]);
      await userEvent.click(screen.getByRole("button", { name: "Set" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Access()]]);
    });

    it("keeps the wallpaper", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(withPicture)} />);
      host.push([wallpaper(1)]);
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });

    it("installs a launcher under the name typed", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([launcher(1)]);
      await userEvent.clear(screen.getByLabelText("Name"));
      await userEvent.type(screen.getByLabelText("Name"), "Work mail");
      await userEvent.click(screen.getByRole("button", { name: "Add" }));

      expect(host.answers).toEqual([
        [1, PortalAnswer.DynamicLauncher("Work mail")],
      ]);
    });

    it("cannot install a launcher with no name", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([launcher(1)]);
      await userEvent.clear(screen.getByLabelText("Name"));

      expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    });

    it("allows the USB devices", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([usb(1)]);
      await userEvent.click(screen.getByRole("button", { name: "Allow" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Access()]]);
    });

    it("refuses a kind it has no dialog for", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([PortalRequest.Unknown(from("", 4), "wobble")]);

      expect(host.answers).toEqual([[4, PortalAnswer.Refused()]]);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  describe("dialogs the shell chooses", () => {
    const ShellAccess = ({
      answer,
      request,
    }: PortalDialogProps<PortalKind.Access>) => (
      <Button
        onClick={() => {
          answer(PortalAnswer.Access());
        }}
      >
        {`Shell asks: ${request.body.title}`}
      </Button>
    );
    const dialogs = { [PortalKind.Access]: ShellAccess };

    it("draws the shell's dialog for its kind, answering through it", async () => {
      const host = new FakeHost();
      render(<PortalDialogs dialogs={dialogs} domicile={host.domicile} />);
      host.push([access(1)]);
      await userEvent.click(
        screen.getByRole("button", { name: "Shell asks: Use the camera?" }),
      );

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(host.answers).toEqual([[1, PortalAnswer.Access()]]);
    });

    it("draws manganese's dialog for a kind the shell leaves out", async () => {
      const host = new FakeHost();
      render(
        <PortalDialogs dialogs={dialogs} domicile={host.with(desktop())} />,
      );
      host.push([usb(1)]);
      await named();

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Keys wants to use USB devices",
      );
    });
  });

  describe("remote desktop", () => {
    it("offers each device asked for, all on, and the clipboard", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([remoteDesktop(1, true)]);

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Remote wants to control your computer",
      );
      expect(
        screen.queryByRole("switch", { name: "Touchscreen" }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole("switch", { name: "Keyboard" })).toBeChecked();
      expect(screen.getByRole("switch", { name: "Pointer" })).toBeChecked();
      expect(
        screen.getByRole("switch", { name: "Share clipboard" }),
      ).toBeChecked();
    });

    it("offers no clipboard when none was asked for", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([remoteDesktop(1, false)]);

      expect(
        screen.queryByRole("switch", { name: "Share clipboard" }),
      ).not.toBeInTheDocument();
    });

    it("grants what is left on", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([remoteDesktop(1, true)]);
      await userEvent.click(screen.getByRole("switch", { name: "Keyboard" }));
      await userEvent.click(
        screen.getByRole("switch", { name: "Share clipboard" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Allow" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.RemoteDesktop(
            { keyboard: false, pointer: true, touchscreen: false },
            false,
          ),
        ],
      ]);
    });

    it("denies", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([remoteDesktop(1, true)]);
      await userEvent.click(screen.getByRole("button", { name: "Deny" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });
  });

  describe("agent", () => {
    const window = (
      id: string,
      title: string,
      browser = false,
    ): AgentWindow => ({
      app: undefined,
      browser,
      id,
      title,
    });
    const PULL_REQUESTS = window("w1", "Pull requests", true);
    const agent = (id: number) =>
      PortalRequest.Agent(from("", id), {
        agent: "Claude Code",
        current: undefined,
        remembered: false,
        windows: [window("n1", "Notes"), PULL_REQUESTS, window("n2", "")],
      });

    it("asks in the agent's own name, offering the entire desktop first", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([agent(1)]);

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Let Claude Code use your desktop?",
      );
      expect(
        screen.getByRole("radio", { name: /Full control/u }),
      ).toBeChecked();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    });

    it("warns what full control hands over", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([agent(1)]);

      expect(screen.getByRole("note")).toHaveTextContent(
        "This hands Claude Code your computer",
      );
      expect(
        screen.getByRole("button", { name: "Give full control" }),
      ).toBeInTheDocument();
    });

    it("hides the warning for only some windows", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([agent(1)]);
      await userEvent.click(
        screen.getByRole("radio", { name: /Only these windows/u }),
      );

      expect(screen.queryByRole("note")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Allow" })).toBeInTheDocument();

      await userEvent.click(
        screen.getByRole("radio", { name: /Full control/u }),
      );
      expect(screen.getByRole("note")).toBeInTheDocument();
      expect(
        screen.getByRole("radio", { name: /Full control/u }),
      ).toHaveAccessibleDescription(/This hands Claude Code your computer/u);
    });

    it("gives full control", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([agent(1)]);
      await userEvent.click(
        screen.getByRole("button", { name: "Give full control" }),
      );

      expect(host.answers).toEqual([[1, PortalAnswer.Agent({ kind: "desk" })]]);
    });

    it("lists the windows, none checked, under only these windows", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([agent(1)]);
      await userEvent.click(
        screen.getByRole("radio", { name: /Only these windows/u }),
      );

      const windows = screen.getAllByRole("checkbox");
      expect(windows.map((window) => window.textContent)).toEqual([
        "NotesWindow",
        "Pull requestsBrowser",
        "Untitled windowWindow",
      ]);
      for (const window of windows) {
        expect(window).not.toBeChecked();
      }
      expect(screen.getByRole("button", { name: "Allow" })).toBeDisabled();
      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Private windows are never shared.",
      );
    });

    it("lets only the checked windows in", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([agent(1)]);
      await userEvent.click(
        screen.getByRole("radio", { name: /Only these windows/u }),
      );
      await userEvent.click(
        screen.getByRole("checkbox", { name: /Pull requests/u }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Allow" }));

      expect(host.answers).toEqual([
        [1, PortalAnswer.Agent({ kind: "windows", windows: [PULL_REQUESTS] })],
      ]);
    });

    it("cancels", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([agent(1)]);
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });

    it("remembers an agent given full control, when asked to", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([agent(1)]);
      const remember = screen.getByRole("switch", {
        name: "Remember for Claude Code",
      });
      expect(remember).not.toBeChecked();
      await userEvent.click(remember);
      await userEvent.click(
        screen.getByRole("button", { name: "Give full control" }),
      );

      expect(host.answers).toEqual([
        [1, PortalAnswer.Agent({ kind: "desk" }, true)],
      ]);
    });

    it("offers no remembering for only some windows", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([agent(1)]);
      await userEvent.click(
        screen.getByRole("radio", { name: /Only these windows/u }),
      );

      expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    });

    it("changes an agent from what it reaches now, and saves", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      const asked = agent(1);
      host.push([
        {
          ...asked,
          body: {
            ...asked.body,
            current: { kind: "windows", windows: [window("n1", "Notes")] },
          },
        },
      ]);

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Change what Claude Code can use",
      );
      expect(
        screen.getByRole("radio", { name: /Only these windows/u }),
      ).toBeChecked();
      expect(screen.getByRole("checkbox", { name: /Notes/u })).toBeChecked();
      await userEvent.click(
        screen.getByRole("radio", { name: /Full control/u }),
      );
      expect(
        screen.getByRole("switch", { name: "Remember for Claude Code" }),
      ).not.toBeChecked();
      await userEvent.click(
        screen.getByRole("button", { name: "Give full control" }),
      );

      expect(host.answers).toEqual([[1, PortalAnswer.Agent({ kind: "desk" })]]);
    });

    it("starts a remembered agent's change with Remember on", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      const asked = agent(1);
      host.push([
        {
          ...asked,
          body: { ...asked.body, current: { kind: "desk" }, remembered: true },
        },
      ]);

      expect(
        screen.getByRole("switch", { name: "Remember for Claude Code" }),
      ).toBeChecked();
    });

    it("is listed while in control, unless the shell shows agents itself", async () => {
      const session = Capturing.Agent(
        { appId: "", id: 9 },
        { actions: [], agent: "Claude Code", reach: { kind: "desk" } },
      );
      const host = new FakeHost();
      const { rerender } = render(<PortalDialogs domicile={host.domicile} />);
      host.push([], [session]);
      expect(screen.getByRole("listitem")).toHaveTextContent(
        "In control: Claude Code — full control",
      );
      await userEvent.click(screen.getByRole("button", { name: "Change" }));
      expect(host.sessionCalls).toEqual([["portals.changeAgent", 9]]);

      rerender(<PortalDialogs domicile={host.domicile} omitAgents />);
      expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    });
  });

  describe("input capture", () => {
    it("names the application and the devices it would take", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([inputCapture(1)]);

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Barrier wants to capture your keyboard and pointer when the pointer leaves the screen.",
      );
    });

    it("allows", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([inputCapture(1)]);
      await userEvent.click(screen.getByRole("button", { name: "Allow" }));

      expect(host.answers).toEqual([[1, PortalAnswer.InputCapture()]]);
    });

    it("denies", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([inputCapture(1)]);
      await userEvent.click(screen.getByRole("button", { name: "Deny" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });
  });

  describe("print", () => {
    const twoPrinters = [
      printer("office", {
        colorMode: ColorMode.Monochrome,
        sides: Sides.OneSided,
      }),
      printer("lab", { media: "na_letter_8.5x11in" }),
    ];

    it("names only the document when it doesn't know who prints", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([{ ...print(1, twoPrinters), appId: "" }]);

      expect(screen.getByText("“Report”")).toBeInTheDocument();
    });

    it("prints the starting printer's options as they stand", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([print(1, twoPrinters)]);

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Editor prints “Report”",
      );
      expect(
        screen.getByRole("combobox", { name: "Destination" }).textContent,
      ).toContain("office printer");
      expect(
        screen.getByRole("combobox", { name: "Two-sided" }).textContent,
      ).toContain("Off");
      expect(screen.queryByRole("combobox", { name: "Quality" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Print it" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.Print("office", {
            colorMode: ColorMode.Monochrome,
            copies: 1,
            media: "iso_a4_210x297mm",
            orientation: undefined,
            pages: [],
            quality: undefined,
            sides: Sides.OneSided,
          }),
        ],
      ]);
    });

    it("takes another printer's options and paper", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([print(1, twoPrinters)]);

      await choose(user, "Destination", "lab printer");
      await user.click(screen.getByRole("button", { name: "Print it" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.Print("lab", {
            colorMode: undefined,
            copies: 1,
            media: "na_letter_8.5x11in",
            orientation: undefined,
            pages: [],
            quality: undefined,
            sides: undefined,
          }),
        ],
      ]);
    });

    it("keeps the pages and copies typed for another printer", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([print(1, twoPrinters)]);

      await choose(user, "Pages", "Custom");
      await user.type(screen.getByRole("textbox", { name: "Page range" }), "2");
      await user.type(
        screen.getByRole("spinbutton", { name: "Copies" }),
        "{Backspace}5",
      );
      await choose(user, "Destination", "lab printer");

      expect(
        screen.getByRole("combobox", { name: "Pages" }).textContent,
      ).toContain("Custom");
      expect(screen.getByRole("textbox", { name: "Page range" })).toHaveValue(
        "2",
      );
      expect(screen.getByRole("spinbutton", { name: "Copies" })).toHaveValue(5);
    });

    it("drops the copies typed for a printer that makes fewer", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([print(1, twoPrinters)]);

      await user.type(
        screen.getByRole("spinbutton", { name: "Copies" }),
        "{Backspace}5",
      );
      await choose(user, "Destination", "Save to PDF");

      expect(screen.getByRole("button", { name: "Save…" })).toBeEnabled();
    });

    it("takes the layout chosen", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([print(1, twoPrinters)]);

      await choose(user, "Layout", "Landscape");
      await user.click(screen.getByRole("button", { name: "Print it" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.Print("office", {
            colorMode: ColorMode.Monochrome,
            copies: 1,
            media: "iso_a4_210x297mm",
            orientation: Orientation.Landscape,
            pages: [],
            quality: undefined,
            sides: Sides.OneSided,
          }),
        ],
      ]);
    });

    it("takes the copies typed", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([print(1, twoPrinters)]);

      await user.clear(screen.getByRole("spinbutton", { name: "Copies" }));
      await user.type(screen.getByRole("spinbutton", { name: "Copies" }), "3");
      await user.click(screen.getByRole("button", { name: "Print it" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.Print("office", {
            colorMode: ColorMode.Monochrome,
            copies: 3,
            media: "iso_a4_210x297mm",
            orientation: undefined,
            pages: [],
            quality: undefined,
            sides: Sides.OneSided,
          }),
        ],
      ]);
    });

    it("takes the pages typed", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([print(1, twoPrinters)]);

      expect(screen.queryByRole("textbox", { name: "Page range" })).toBeNull();
      await choose(user, "Pages", "Custom");
      await user.type(
        screen.getByRole("textbox", { name: "Page range" }),
        "1-2, 5",
      );
      await user.click(screen.getByRole("button", { name: "Print it" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.Print("office", {
            colorMode: ColorMode.Monochrome,
            copies: 1,
            media: "iso_a4_210x297mm",
            orientation: undefined,
            pages: [
              { first: 1, last: 2 },
              { first: 5, last: 5 },
            ],
            quality: undefined,
            sides: Sides.OneSided,
          }),
        ],
      ]);
    });

    it("will not print more copies than allowed", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([print(1, twoPrinters)]);

      await user.clear(screen.getByRole("spinbutton", { name: "Copies" }));
      await user.type(screen.getByRole("spinbutton", { name: "Copies" }), "10");

      expect(screen.getByRole("button", { name: "Print it" })).toBeDisabled();
    });

    it("will not print pages it cannot read", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([print(1, twoPrinters)]);

      await choose(user, "Pages", "Custom");
      expect(screen.getByRole("button", { name: "Print it" })).toBeDisabled();
      await user.type(
        screen.getByRole("textbox", { name: "Page range" }),
        "3-1",
      );
      expect(
        screen.getByRole("textbox", { name: "Page range" }),
      ).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByRole("button", { name: "Print it" })).toBeDisabled();
    });

    it("saves a PDF where the user picks, with its paper and pages", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([print(1, twoPrinters)]);

      await choose(user, "Destination", "Save to PDF");
      expect(screen.queryByRole("spinbutton", { name: "Copies" })).toBeNull();
      await choose(user, "Pages", "Custom");
      await user.type(screen.getByRole("textbox", { name: "Page range" }), "2");
      await user.click(screen.getByRole("button", { name: "Save…" }));
      await listed();

      expect(screen.getByRole("combobox", { name: "Name" })).toHaveValue(
        "Report.pdf",
      );
      await user.click(screen.getByRole("button", { name: "Save" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.SaveToPdf("/home/me/Report.pdf", {
            colorMode: undefined,
            copies: 1,
            media: "na_letter_8.5x11in",
            orientation: Orientation.Portrait,
            pages: [{ first: 2, last: 2 }],
            quality: undefined,
            sides: undefined,
          }),
        ],
      ]);
    });

    it("names the PDF of a document that is one once", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([print(1, [], "", "Bill.PDF")]);

      await user.click(screen.getByRole("button", { name: "Save…" }));
      await listed();

      expect(screen.getByRole("combobox", { name: "Name" })).toHaveValue(
        "Bill.pdf",
      );
    });

    it("goes back to its options when the PDF's picker is canceled", async () => {
      const user = userEvent.setup();
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(home())} />);
      host.push([print(1, twoPrinters)]);

      await choose(user, "Destination", "Save to PDF");
      await user.click(screen.getByRole("button", { name: "Save…" }));
      await listed();
      await user.click(screen.getByRole("button", { name: "Cancel" }));

      expect(
        screen.getByRole("combobox", { name: "Destination" }).textContent,
      ).toContain("Save to PDF");
      expect(host.answers).toEqual([]);
    });

    it("offers a PDF when no printers are set up", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([print(1, [], "")]);

      expect(
        screen.getByRole("combobox", { name: "Destination" }).textContent,
      ).toContain("Save to PDF");
      expect(screen.getByText("No printers are set up.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save…" })).toBeEnabled();
    });

    it("cancels", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([print(1, twoPrinters)]);
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });
  });

  describe("screenshot", () => {
    it("lists the whole desk, each screen and each window beside the frozen desk", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenshot(1)]);

      expect(screen.getByRole("img", { name: "The desk" })).toHaveAttribute(
        "src",
        "data:image/png;base64,AA==",
      );
      expect(screen.getByRole("dialog")).toHaveTextContent("Shooter asks");
      expect(screen.getByRole("radio", { name: "Everything" })).toBeChecked();
      // A screen by its make and model, else its output's name.
      const screens = radiosNamed("Screens", ["BOE NE135A1M-NY1", "HDMI-A-1"]);
      expect(screens.actual).toEqual(screens.expected);
      const windows = radiosNamed("Windows", ["Kitty: ~/src"]);
      expect(windows.actual).toEqual(windows.expected);
    });

    it("outlines the pick on the desk, with its size", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenshot(1)]);
      expect(screen.getByRole("dialog")).toHaveTextContent("300 × 100");
      await userEvent.click(screen.getByRole("radio", { name: "HDMI-A-1" }));

      expect(screen.getByRole("dialog")).toHaveTextContent("100 × 100");
    });

    it("moves the pick with the arrow keys", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenshot(1)]);
      screen.getByRole("radio", { name: "Everything" }).focus();
      await userEvent.keyboard("{ArrowDown}{ArrowDown}");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.Screenshot(
            { height: 100, width: 100, x: 200, y: 0 },
            false,
          ),
        ],
      ]);
    });

    it("names each window by its application, with its icon", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      const shot = screenshot(1);
      host.push([
        {
          ...shot,
          body: {
            ...shot.body,
            windows: [
              { appId: "firefox", id: "app-1", title: "Notes" },
              { appId: "", id: "app-2", title: "" },
            ],
          },
        },
      ]);

      const notes = await screen.findByRole("radio", {
        name: "Firefox: Notes",
      });
      // The app's icon loads after the radio carries the app's name.
      await waitFor(() => {
        expect(
          within(notes).getByRole("presentation").getAttribute("src"),
        ).toStartWith("data:image/svg+xml");
      });
      expect(
        screen.getByRole("radio", { name: "Untitled window" }),
      ).toBeInTheDocument();
    });

    it("shows each browser window's page icon", () => {
      const host = new FakeHost();
      host.fake.set({
        browser: {
          windows: [
            browserWindow("1", "Settings"),
            browserWindow("2", "Blank"),
          ],
        },
      });
      const elements = [
        iconed("1", "data:image/svg+xml,settings"),
        iconed("2", ""),
      ];
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenshot(1)]);
      const settings = screen.getByRole("radio", { name: "Browser: Settings" });
      const blank = screen.getByRole("radio", { name: "Browser: Blank" });
      for (const element of elements) {
        element.remove();
      }

      expect(
        within(settings).getByRole("presentation").getAttribute("src"),
      ).toBe("data:image/svg+xml,settings");
      expect(within(blank).queryByRole("presentation")).not.toBeInTheDocument();
    });

    it("names an app window by its app, with the app's icon over its page's", async () => {
      const host = new FakeHost();
      host.fake.set({
        browser: {
          windows: [
            { ...browserWindow("1", "Notes"), appId: "firefox", isApp: true },
          ],
        },
      });
      const element = iconed("1", "data:image/png;base64,page");
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([screenshot(1)]);

      const notes = await screen.findByRole("radio", {
        name: "Firefox: Notes",
      });
      // The radio can carry the app's name before the app's icon has loaded,
      // while it still shows the page's (seen in CI).
      await waitFor(() => {
        expect(
          within(notes).getByRole("presentation").getAttribute("src"),
        ).toStartWith("data:image/svg+xml");
      });
      element.remove();
    });

    it("saves a window the shell shows from its own frame, without what is over it", async () => {
      const host = new FakeHost();
      render(
        <PortalDialogs
          domicile={host.domicile}
          shownWindows={() => [
            ShownWindow.App("app-3", { height: 10, width: 20, x: 0, y: 5 }),
          ]}
        />,
      );
      host.push([screenshot(1)]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Kitty: ~/src" }),
      );
      expect(screen.getByRole("dialog")).not.toHaveTextContent("Not on screen");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(host.answers).toEqual([
        [1, PortalAnswer.ScreenshotWindow("app-3", false)],
      ]);
    });

    it("saves a window the shell does not show from its own last frame", async () => {
      // A tab behind another, or a window on another workspace.
      const host = new FakeHost();
      render(
        <PortalDialogs domicile={host.domicile} shownWindows={() => []} />,
      );
      host.push([screenshot(1)]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Kitty: ~/src" }),
      );

      expect(screen.getByRole("dialog")).toHaveTextContent(
        "Not on screen: saved as it last drew itself.",
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(host.answers).toEqual([
        [1, PortalAnswer.ScreenshotWindow("app-3", false)],
      ]);
    });

    it("saves a part dragged over a window that is not on screen", async () => {
      const host = new FakeHost();
      render(
        <PortalDialogs
          domicile={host.with(previewing())}
          shownWindows={() => []}
        />,
      );
      host.push([screenshot(1)]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Kitty: ~/src" }),
      );
      loaded200x100(await screen.findByRole("img", { name: "Kitty: ~/src" }));
      const preview = drawnAtHalfSize(
        screen.getByRole("group", {
          name: "Drag to pick a part of the window",
        }),
      );
      fireEvent.pointerDown(preview, { clientX: 60, clientY: 30 });
      fireEvent.pointerMove(preview, { clientX: 20, clientY: 45 });
      fireEvent.pointerUp(preview, { clientX: 20, clientY: 45 });

      expect(screen.getByRole("figure")).toHaveTextContent("54 × 31");
      expect(screen.getByRole("dialog")).toHaveTextContent(
        "A part of the window",
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.ScreenshotWindow("app-3", false, {
            height: 31,
            width: 54,
            x: 13,
            y: 20,
          }),
        ],
      ]);
    });

    it("previews a window that is not on screen as it last drew itself", async () => {
      const host = new FakeHost();
      host.fake.set({ browser: { windows: [browserWindow("2", "Hidden")] } });
      render(
        <PortalDialogs
          domicile={host.with(previewing())}
          shownWindows={() => []}
        />,
      );
      host.push([screenshot(1)]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Kitty: ~/src" }),
      );

      expect(
        await screen.findByRole("img", { name: "Kitty: ~/src" }),
      ).toHaveAttribute("src", "data:image/png;base64,app-3");
      await userEvent.click(
        screen.getByRole("radio", { name: "Browser: Hidden" }),
      );
      expect(
        await screen.findByRole("img", { name: "Browser: Hidden" }),
      ).toHaveAttribute("src", "data:image/png;base64,2");
      await userEvent.click(screen.getByRole("radio", { name: "Everything" }));
      expect(screen.getByRole("img", { name: "The desk" })).toBeInTheDocument();
    });

    // A preview of another shape would resize the dialog on every pick.
    it("draws a preview in the desk's box, so the dialog keeps its size", async () => {
      const host = new FakeHost();
      render(
        <PortalDialogs
          domicile={host.with(previewing())}
          shownWindows={() => []}
        />,
      );
      host.push([screenshot(1)]);
      const box = (element: HTMLElement) => element.parentElement?.style;
      const desk = box(screen.getByRole("img", { name: "The desk" }));

      await userEvent.click(
        screen.getByRole("radio", { name: "Kitty: ~/src" }),
      );
      const preview = box(
        await screen.findByRole("img", { name: "Kitty: ~/src" }),
      );

      expect(preview?.aspectRatio).toBe(desk?.aspectRatio);
      expect(preview?.inlineSize).toBe(desk?.inlineSize);
    });

    it("says when a window's preview cannot be drawn", async () => {
      const host = new FakeHost();
      host.fake.set({ browser: { windows: [browserWindow("9", "Gone")] } });
      render(
        <PortalDialogs
          domicile={host.with(previewing())}
          shownWindows={() => []}
        />,
      );
      host.push([screenshot(1)]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Browser: Gone" }),
      );

      expect(await screen.findByText("No preview")).toBeInTheDocument();
    });

    it("saves each browser window from its page alone, shown or not", async () => {
      // "Hidden" is a tab behind another in a stack.
      const host = new FakeHost();
      host.fake.set({
        browser: {
          windows: [
            browserWindow("1", "Pull requests"),
            browserWindow("2", "Hidden"),
          ],
        },
      });
      render(
        <PortalDialogs
          domicile={host.domicile}
          shownWindows={() => [
            // Past the desk's right edge, at 140.
            ShownWindow.Browser("1", { height: 40, width: 100, x: 50, y: 10 }),
          ]}
        />,
      );
      host.push([screenshot(1)]);
      const listed = radiosNamed("Windows", [
        "Kitty: ~/src",
        "Browser: Pull requests",
        "Browser: Hidden",
      ]);
      expect(listed.actual).toEqual(listed.expected);
      await userEvent.click(
        screen.getByRole("radio", { name: "Browser: Hidden" }),
      );
      expect(screen.getByRole("dialog")).toHaveTextContent("Not on screen");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(host.answers).toEqual([
        [1, PortalAnswer.ScreenshotBrowserWindow("2", false)],
      ]);
    });

    it("finds the windows the page draws when the shell does not say", async () => {
      const host = new FakeHost();
      host.fake.set({
        browser: { windows: [browserWindow("1", "Pull requests")] },
      });
      const elements = [
        drawn("app", ["app-id", "app-3"], {
          height: 10,
          width: 20,
          x: 0,
          y: 5,
        }),
        drawn("webview", ["window", "1"], { height: 5, width: 5, x: 0, y: 0 }),
        // The shell's own page, such as a preview.
        drawn("webview", undefined, { height: 40, width: 100, x: 0, y: 0 }),
      ];
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenshot(1)]);
      const windows = within(screen.getByRole("group", { name: "Windows" }));
      const listed = radiosNamed("Windows", [
        "Kitty: ~/src",
        "Browser: Pull requests",
      ]);
      expect(listed.actual).toEqual(listed.expected);
      await userEvent.click(
        windows.getByRole("radio", { name: "Kitty: ~/src" }),
      );
      expect(screen.getByRole("dialog")).not.toHaveTextContent("Not on screen");
      await userEvent.click(
        windows.getByRole("radio", { name: "Browser: Pull requests" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      for (const element of elements) {
        element.remove();
      }

      expect(host.answers).toEqual([
        [1, PortalAnswer.ScreenshotBrowserWindow("1", false)],
      ]);
    });

    it("names no asker when the shell asked for it", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([{ ...screenshot(1), appId: SHELL_APP_ID }]);

      expect(screen.getByRole("dialog")).toHaveTextContent("Take a screenshot");
      expect(screen.getByRole("dialog")).not.toHaveTextContent("asks");
    });

    it("saves the whole desk, picked again", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenshot(1)]);
      await userEvent.click(screen.getByRole("radio", { name: "Everything" }));
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.Screenshot(
            { height: 100, width: 300, x: 0, y: 0 },
            false,
          ),
        ],
      ]);
    });

    it("saves an area dragged on the desk", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenshot(1)]);
      const desk = drawnAtHalfSize(
        screen.getByRole("group", { name: "Drag to pick an area" }),
      );
      fireEvent.pointerDown(desk, { clientX: 60, clientY: 30 });
      fireEvent.pointerMove(desk, { clientX: 20, clientY: 45 });
      fireEvent.pointerUp(desk, { clientX: 20, clientY: 45 });
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.Screenshot(
            { height: 31, width: 81, x: 20, y: 20 },
            false,
          ),
        ],
      ]);
    });

    it("copies the window picked with Ctrl+C instead of saving it", async () => {
      const host = new FakeHost();
      render(
        <PortalDialogs domicile={host.domicile} shownWindows={() => []} />,
      );
      host.push([screenshot(1)]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Kitty: ~/src" }),
      );
      await userEvent.keyboard("{Control>}c{/Control}");

      expect(host.answers).toEqual([
        [1, PortalAnswer.ScreenshotWindow("app-3", true)],
      ]);
    });

    it("copies nothing more with Ctrl+C as it animates out", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenshot(1)]);
      await userEvent.keyboard("{Control>}c{/Control}");
      host.push([]);
      fireEvent.keyDown(document, { ctrlKey: true, key: "c" });

      expect(host.answers).toHaveLength(1);
    });

    it("copies an area dragged on the desk with Ctrl+C", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenshot(1)]);
      const desk = drawnAtHalfSize(
        screen.getByRole("group", { name: "Drag to pick an area" }),
      );
      fireEvent.pointerDown(desk, { clientX: 60, clientY: 30 });
      fireEvent.pointerMove(desk, { clientX: 20, clientY: 45 });
      fireEvent.pointerUp(desk, { clientX: 20, clientY: 45 });
      await userEvent.keyboard("{Control>}c{/Control}");

      expect(host.answers).toEqual([
        [
          1,
          PortalAnswer.Screenshot(
            { height: 31, width: 81, x: 20, y: 20 },
            true,
          ),
        ],
      ]);
    });

    it("copies the pick with the Copy button", async () => {
      const host = new FakeHost();
      render(
        <PortalDialogs domicile={host.domicile} shownWindows={() => []} />,
      );
      host.push([screenshot(1)]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Kitty: ~/src" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Copy" }));

      expect(host.answers).toEqual([
        [1, PortalAnswer.ScreenshotWindow("app-3", true)],
      ]);
    });

    describe("selected on screen", () => {
      it("draws the frozen desk under the selection", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenshot(1)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );

        expect(screen.getByRole("img", { name: "The desk" })).toHaveStyle({
          height: "50px",
          left: "-10px",
          top: "0px",
          width: "150px",
        });
      });

      it("saves the area in the frame's pixels", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenshot(1)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        dragOnScreen([0, 10], [40, 30]);
        await userEvent.click(screen.getByRole("button", { name: "Save" }));

        expect(host.answers).toEqual([
          [
            1,
            PortalAnswer.Screenshot(
              { height: 40, width: 80, x: 20, y: 20 },
              false,
            ),
          ],
        ]);
      });

      it("copies the area", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenshot(1)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        dragOnScreen([0, 10], [40, 30]);
        await userEvent.click(screen.getByRole("button", { name: "Copy" }));

        expect(host.answers).toEqual([
          [
            1,
            PortalAnswer.Screenshot(
              { height: 40, width: 80, x: 20, y: 20 },
              true,
            ),
          ],
        ]);
      });

      it("copies the area with Ctrl+C, once one is selected", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenshot(1)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        await userEvent.keyboard("{Control>}c{/Control}");
        expect(host.answers).toEqual([]);
        dragOnScreen([0, 10], [40, 30]);
        await userEvent.keyboard("{Control>}c{/Control}");

        expect(host.answers).toEqual([
          [
            1,
            PortalAnswer.Screenshot(
              { height: 40, width: 80, x: 20, y: 20 },
              true,
            ),
          ],
        ]);
      });

      it("takes the keyboard from the window focused before", async () => {
        const host = new FakeHost();
        const page = focusedPage();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenshot(1)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );

        expect(
          screen.getByRole("application", { name: "Drag to select an area" }),
        ).toHaveFocus();
        page.remove();
      });

      it("takes the keyboard back from a window's page", async () => {
        const host = new FakeHost();
        const page = focusedPage();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenshot(1)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        page.focus();

        expect(
          screen.getByRole("application", { name: "Drag to select an area" }),
        ).toHaveFocus();
        page.remove();
      });

      it("fades the dialog out as the picker comes up", () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenshot(1)]);
        fireEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );

        expect(screen.getByRole("dialog", { hidden: true })).toHaveAttribute(
          "data-closed",
        );
        expect(
          screen.getByRole("application", { name: "Drag to select an area" }),
        ).toBeInTheDocument();
      });

      it("draws over a dialog already up, such as the launcher", async () => {
        const host = new FakeHost();
        render(
          <>
            <ModalDialog open title="Launcher">
              <input aria-label="Search" />
            </ModalDialog>
            <PortalDialogs domicile={host.domicile} />
          </>,
        );
        host.push([screenshot(1)]);
        await userEvent.click(
          await screen.findByRole("button", { name: "Select on screen" }),
        );
        const picker = screen.getByRole("application", {
          name: "Drag to select an area",
        });
        const launcher = screen.getByRole("dialog", {
          hidden: true,
          name: "Launcher",
        });

        // Last on the body, so it stacks above the launcher's layer.
        expect(picker.parentElement).toBe(document.body);
        expect(
          launcher.compareDocumentPosition(picker) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      });

      it("fades out on Escape, then shows the dialog", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenshot(1)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        // Taken while up: the dialog back over it hides it from the tree.
        const picker = screen.getByRole("application", {
          name: "Drag to select an area",
        });
        await userEvent.keyboard("{Escape}");

        expect(picker).toHaveAttribute("data-leaving");
        transitionEnd(picker, "opacity");
        expect(picker).not.toBeInTheDocument();
        expect(
          await screen.findByRole("button", { name: "Select on screen" }),
        ).toBeInTheDocument();
      });

      it("fades out once answered", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenshot(1)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        host.push([]);
        const picker = screen.getByRole("application", {
          hidden: true,
          name: "Drag to select an area",
        });

        expect(picker).toHaveAttribute("data-leaving");
        transitionEnd(picker, "opacity");
        expect(picker).not.toBeInTheDocument();
        expect(
          screen.queryByRole("dialog", { hidden: true }),
        ).not.toBeInTheDocument();
      });

      it("copies nothing more with Ctrl+C as it fades out", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenshot(1)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        dragOnScreen([0, 10], [40, 30]);
        await userEvent.keyboard("{Control>}c{/Control}");
        host.push([]);
        fireEvent.keyDown(document, { ctrlKey: true, key: "c" });

        expect(host.answers).toHaveLength(1);
      });

      it("lets a window's page have the keyboard back as it fades out", async () => {
        const host = new FakeHost();
        const page = focusedPage();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenshot(1)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        host.push([]);
        page.focus();

        expect(page).toHaveFocus();
        page.remove();
      });

      it("leaves focus that moves to the shell", async () => {
        const host = new FakeHost();
        render(
          <>
            <input aria-label="Passphrase" />
            <PortalDialogs domicile={host.domicile} />
          </>,
        );
        host.push([screenshot(1)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        screen.getByRole("textbox", { name: "Passphrase" }).focus();

        expect(
          screen.getByRole("textbox", { name: "Passphrase" }),
        ).toHaveFocus();
      });
    });

    it("cancels", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenshot(1)]);
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });
  });

  describe("pick color", () => {
    it("starts at the middle of the frozen desk", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([pickColor(1)]);

      expect(
        screen.getByRole("button", { name: "Pick the pixel at 150, 50" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "The desk" })).toBeInTheDocument();
    });

    it("picks the pixel the arrow keys move to", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([pickColor(1)]);
      screen.getByRole("button", { name: /^Pick the pixel/ }).focus();
      await userEvent.keyboard("{ArrowRight}{ArrowRight}{ArrowUp}{Enter}");

      expect(host.answers).toEqual([
        [1, PortalAnswer.PickColor({ x: 152, y: 49 })],
      ]);
    });

    it("picks the pixel clicked", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([pickColor(1)]);
      const desk = drawnAtHalfSize(
        screen.getByRole("button", { name: /^Pick the pixel/ }),
      );
      fireEvent.pointerMove(desk, { clientX: 15, clientY: 69 });

      expect(desk).toHaveAccessibleName("Pick the pixel at 10, 98");
      fireEvent.click(desk, { clientX: 15, clientY: 69 });
      expect(host.answers).toEqual([
        [1, PortalAnswer.PickColor({ x: 10, y: 98 })],
      ]);
    });

    it("cancels", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([pickColor(1)]);
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(host.answers).toEqual([[1, PortalAnswer.Canceled()]]);
    });
  });

  describe("capturing", () => {
    it("shows nothing while no session runs", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([]);

      expect(screen.queryByRole("list")).not.toBeInTheDocument();
    });

    it("names each session's application and what it holds", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push(
        [],
        [
          controlling(5, true),
          takingInput(6),
          Capturing.ScreenCast(
            { appId: "us.zoom.Zoom", id: 7 },
            {
              sources: [
                Captured.Window({ appId: "", id: "app-3", title: "Notes" }),
                Captured.Window({ appId: "", id: "app-4", title: "" }),
                Captured.Monitor({ description: "", name: "drm-1" }),
                Captured.Monitor({
                  description: "Dell Inc. DELL U2720Q",
                  name: "DP-1",
                }),
                Captured.Desk(),
                Captured.Region({
                  monitor: { description: "", name: "drm-1" },
                  position: [0, 0],
                  size: [10, 10],
                }),
                Captured.Region({
                  monitor: undefined,
                  position: [-50, 0],
                  size: [10, 10],
                }),
              ],
            },
          ),
          Capturing.Unknown({ appId: "", id: 8 }, "screenshot"),
        ],
      );

      expect(
        screen
          .getAllByRole("listitem")
          .map((item) => item.firstChild?.textContent),
      ).toEqual([
        "Remote control: Remote — keyboard, pointer, clipboard",
        "Input capture: Barrier — keyboard, pointer",
        "Sharing: Zoom — Notes, Untitled window, Screen drm-1, Dell Inc. DELL U2720Q, All screens, Part of Screen drm-1, Part of the desktop",
        "screenshot: An application",
      ]);
    });

    it("names a session's application by its desktop entry, with its icon", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.with(desktop())} />);
      host.push([], [takingInput(6, "firefox")]);

      expect(
        await screen.findByText("Input capture: Firefox — keyboard, pointer"),
      ).toBeInTheDocument();
      // The app's icon loads after its name.
      await waitFor(() => {
        expect(screen.getByRole("presentation")).toHaveAttribute(
          "src",
          "data:image/svg+xml;base64,PHN2Zy8+",
        );
      });
    });

    it("leaves screen casts out when the shell shows them", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} omitScreenCasts />);
      host.push(
        [],
        [
          takingInput(6),
          Capturing.ScreenCast(
            { appId: "us.zoom.Zoom", id: 7 },
            { sources: [] },
          ),
        ],
      );

      expect(
        screen.getAllByRole("listitem").map((item) => item.textContent),
      ).toEqual(["Input capture: Barrier — keyboard, pointerStop"]);
    });

    it("stops a session", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([], [controlling(5, false), takingInput(6)]);
      const [, capture] = screen.getAllByRole("listitem");
      if (capture === undefined) {
        throw new Error("no second session");
      }
      await userEvent.click(
        within(capture).getByRole("button", { name: "Stop" }),
      );

      expect(host.sessionCalls).toEqual([["portals.stopCapturing", 6]]);
    });
  });
});

describe("screen recording", () => {
  const recording = (id: number, more: Partial<RecordingBody> = {}) =>
    Capturing.Recording(
      { appId: SHELL_APP_ID, id },
      {
        file: "/home/me/Videos/Screen recordings/a.webm",
        recordedMs: 65_000,
        runningSinceMs: undefined,
        sources: [
          Captured.Monitor({ description: "Dell U3219Q", name: "drm-1" }),
        ],
        ...more,
      },
    );

  afterEach(() => {
    setSystemTime();
    delete (globalThis as { RestrictionTarget?: unknown }).RestrictionTarget;
  });

  it("asks the shell what to record in the screen cast picker", async () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([{ ...screenCast(false, MONITORS, true), appId: SHELL_APP_ID }]);

    expect(screen.getByRole("dialog")).toHaveTextContent("Record your screen");
    expect(screen.queryByText(/wants to record/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "drm-2" }));
    await userEvent.click(screen.getByRole("button", { name: "Record" }));

    expect(host.answers).toEqual([
      [5, PortalAnswer.ScreenCast([SECOND_SCREEN])],
    ]);
  });

  describe("microphone", () => {
    const MICROPHONES = [
      {
        default: true,
        description: "AirPods Pro",
        node: "bluez_input.airpods",
      },
      {
        default: false,
        description: "Built-in microphone",
        node: "alsa_input.pci",
      },
    ];
    const recordScreen = {
      ...screenCast(false, MONITORS),
      appId: SHELL_APP_ID,
    };

    afterEach(() => {
      globalThis.localStorage.clear();
    });

    /** Record the second screen, after `pick`. */
    const record = async (pick?: () => Promise<void> | void) => {
      const host = new FakeHost();
      const view = render(
        <PortalDialogs domicile={host.domicile} microphones={MICROPHONES} />,
      );
      host.push([recordScreen]);
      await userEvent.click(screen.getByRole("radio", { name: "drm-2" }));
      await pick?.();
      await userEvent.click(screen.getByRole("button", { name: "Record" }));
      view.unmount();
      return host.answers;
    };

    const choose = async (name: string | RegExp) => {
      await userEvent.click(
        screen.getByRole("combobox", { name: "Microphone" }),
      );
      await userEvent.click(await screen.findByRole("option", { name }));
    };

    it("records no microphone until one is picked", async () => {
      const answers = await record(() => {
        expect(
          screen.getByRole("combobox", { name: "Microphone" }).textContent,
        ).toContain("No microphone");
        expect(
          screen.queryByRole("switch", { name: /own track/ }),
        ).not.toBeInTheDocument();
      });

      expect(answers).toEqual([[5, PortalAnswer.ScreenCast([SECOND_SCREEN])]]);
    });

    it("records the default microphone, mixed in, or one by name on its own track", async () => {
      const mixed = await record(async () => {
        await choose(/^Default microphone · AirPods Pro$/);
      });
      const own = await record(async () => {
        await choose("Built-in microphone");
        await userEvent.click(
          screen.getByRole("switch", { name: /own track/ }),
        );
      });

      expect([mixed[0]?.[1], own[0]?.[1]]).toEqual([
        PortalAnswer.ScreenCast([SECOND_SCREEN], {
          microphone: { node: undefined, ownTrack: false },
        }),
        PortalAnswer.ScreenCast([SECOND_SCREEN], {
          microphone: { node: "alsa_input.pci", ownTrack: true },
        }),
      ]);
    });

    it("remembers the last microphone picked", async () => {
      await record(async () => {
        await choose("Built-in microphone");
        await userEvent.click(
          screen.getByRole("switch", { name: /own track/ }),
        );
      });

      const again = await record();

      expect(again[0]?.[1]).toMatchObject({
        microphone: { node: "alsa_input.pci", ownTrack: true },
      });
    });

    it("starts with the default microphone when the one picked last is gone, or none when unreadable", async () => {
      globalThis.localStorage.setItem(
        "screen-record-microphone:v1",
        '{"node":"usb-headset","ownTrack":true}',
      );
      const gone = await record();
      globalThis.localStorage.setItem("screen-record-microphone:v1", "{");
      const unreadable = await record();

      expect([gone[0]?.[1], unreadable[0]?.[1]]).toEqual([
        PortalAnswer.ScreenCast([SECOND_SCREEN], {
          microphone: { node: undefined, ownTrack: true },
        }),
        PortalAnswer.ScreenCast([SECOND_SCREEN]),
      ]);
    });

    it("finds the microphone picked last once the microphones are listed", async () => {
      globalThis.localStorage.setItem(
        "screen-record-microphone:v1",
        '{"node":"alsa_input.pci","ownTrack":false}',
      );
      const host = new FakeHost();
      const view = render(
        <PortalDialogs domicile={host.domicile} microphones={[]} />,
      );
      host.push([recordScreen]);
      view.rerender(
        <PortalDialogs domicile={host.domicile} microphones={MICROPHONES} />,
      );
      await userEvent.click(screen.getByRole("radio", { name: "drm-2" }));
      await userEvent.click(screen.getByRole("button", { name: "Record" }));

      expect(host.answers[0]?.[1]).toMatchObject({
        microphone: { node: "alsa_input.pci", ownTrack: false },
      });
    });

    it("offers no microphone to an application's cast", () => {
      const host = new FakeHost();
      render(
        <PortalDialogs domicile={host.domicile} microphones={MICROPHONES} />,
      );
      host.push([screenCast(false, MONITORS)]);

      expect(
        screen.queryByRole("combobox", { name: "Microphone" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("stop recording", () => {
    const recordScreen = {
      ...screenCast(false, MONITORS),
      appId: SHELL_APP_ID,
    };

    /** Record the second screen, after `pick`. */
    const record = async (pick?: () => Promise<void> | void) => {
      const host = new FakeHost();
      const view = render(<PortalDialogs domicile={host.domicile} />);
      host.push([recordScreen]);
      await userEvent.click(screen.getByRole("radio", { name: "drm-2" }));
      await pick?.();
      await userEvent.click(screen.getByRole("button", { name: "Record" }));
      view.unmount();
      return host.answers;
    };

    it("records until it is stopped unless a time is picked, each time", async () => {
      const timed = await record(async () => {
        await userEvent.click(
          screen.getByRole("combobox", { name: "Stop recording" }),
        );
        await userEvent.click(
          await screen.findByRole("option", { name: "After 5 minutes" }),
        );
      });
      const again = await record(() => {
        expect(
          screen.getByRole("combobox", { name: "Stop recording" }).textContent,
        ).toContain("When I stop it");
      });

      expect([timed[0]?.[1], again[0]?.[1]]).toEqual([
        PortalAnswer.ScreenCast([SECOND_SCREEN], { seconds: 300 }),
        PortalAnswer.ScreenCast([SECOND_SCREEN]),
      ]);
    });

    it("offers no time to an application's cast", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenCast(false, MONITORS)]);

      expect(
        screen.queryByRole("combobox", { name: "Stop recording" }),
      ).not.toBeInTheDocument();
    });
  });

  it("shows a toolbar timing the recording, not an indicator row", () => {
    setSystemTime(new Date(100_000));
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([], [recording(7, { runningSinceMs: 95_000 })]);

    const toolbar = screen.getByRole("toolbar", { name: "Screen recording" });
    expect(within(toolbar).getByRole("timer")).toHaveTextContent("1:10");
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("says whether it is recording or paused", () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([], [recording(7, { runningSinceMs: 95_000 })]);
    const toolbar = screen.getByRole("toolbar", { name: "Screen recording" });
    expect(toolbar).toHaveTextContent(/^Recording/);

    host.push([], [recording(7)]);
    expect(toolbar).toHaveTextContent(/^Paused/);
  });

  describe("motion", () => {
    loadStylesheets();

    it("springs its toolbar in from the screen's edge", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([], [recording(7, { runningSinceMs: 95_000 })]);

      expect(
        globalThis.getComputedStyle(
          screen.getByRole("toolbar", { name: "Screen recording" }),
        ).transition,
      ).toBe(springTransition("transform", "smooth"));
    });
  });

  it("leaves its toolbar out of captures of the desk", async () => {
    const hidden: Element[] = [];
    (globalThis as { RestrictionTarget?: unknown }).RestrictionTarget = {
      fromElement: (element: Element) => {
        hidden.push(element);
        return Promise.resolve({});
      },
    };
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([], [recording(7, { runningSinceMs: 95_000 })]);

    await waitFor(() => {
      expect(hidden).toEqual([screen.getByRole("toolbar")]);
    });
  });

  it("pauses, stops and discards the recording", async () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([], [recording(7, { runningSinceMs: 95_000 })]);
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));

    expect(host.sessionCalls).toEqual([
      ["portals.pauseRecording", 7],
      ["portals.stopCapturing", 7],
      ["portals.discardRecording", 7],
    ]);
  });

  it("resumes a paused recording, whose time stands still", async () => {
    setSystemTime(new Date(100_000));
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([], [recording(7)]);

    expect(screen.getByRole("timer")).toHaveTextContent("1:05");
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));

    expect(host.sessionCalls).toEqual([["portals.resumeRecording", 7]]);
  });
});

describe("screen cast", () => {
  it("lists the windows beside the desk, by title over application", async () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.with(desktop())} />);
    host.push([
      screenCast(false, WINDOWS, false, {
        desk: FROZEN,
      }),
    ]);

    expect(screen.getByRole("dialog")).toHaveTextContent("Share a window");
    expect(screen.getByText("Zoom wants to record")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "The desk" })).toHaveAttribute(
      "src",
      "data:image/png;base64,AA==",
    );
    const notes = await screen.findByRole("radio", { name: "Firefox: Notes" });
    // The app's icon loads after the radio carries the app's name.
    await waitFor(() => {
      expect(
        within(notes).getByRole("presentation").getAttribute("src"),
      ).toStartWith("data:image/svg+xml");
    });
    const windows = radiosNamed("Windows", [
      "Firefox: Notes",
      "Untitled window",
    ]);
    expect(windows.actual).toEqual(windows.expected);
  });

  it("shares nothing until a window is picked", () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([screenCast()]);

    expect(screen.getByRole("button", { name: "Share" })).toBeDisabled();
  });

  it("shares the window picked", async () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([screenCast()]);
    await userEvent.click(
      screen.getByRole("radio", { name: "Firefox: Notes" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Share" }));

    expect(host.answers).toEqual([[5, PortalAnswer.ScreenCast([NOTES])]]);
  });

  it("shares several windows when the application asks for more", async () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([screenCast(true)]);
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Firefox: Notes" }),
    );
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Untitled window" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Share" }));

    expect(host.answers).toEqual([
      [5, PortalAnswer.ScreenCast([NOTES, UNTITLED])],
    ]);
  });

  it("cancels", async () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([screenCast()]);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(host.answers).toEqual([[5, PortalAnswer.Canceled()]]);
  });

  describe("browser windows", () => {
    /**
     * The dialogs over `windows`, and `list` to change them, drawing the
     * dialogs again as the desktop does.
     */
    const listing = (windows: ReturnType<typeof browserWindow>[]) => {
      const host = new FakeHost();
      const dialogs = () => (
        <PortalDialogs closedBrowsers={[]} domicile={host.domicile} />
      );
      host.fake.set({ browser: { windows: windows } });
      const { rerender } = render(dialogs());
      return {
        host,
        list: (listed: ReturnType<typeof browserWindow>[]) => {
          host.fake.set({ browser: { windows: listed } });
          rerender(dialogs());
        },
      };
    };

    it("offers each browser window's page alone, shown or not, with its icon, and shares it", async () => {
      const host = new FakeHost();
      host.fake.set({
        browser: {
          windows: [browserWindow("7", "Meet"), browserWindow("8", "Docs")],
        },
      });
      const meet = iconed("7", "https://meet.example/icon.png");
      render(
        <PortalDialogs domicile={host.domicile} shownWindows={() => []} />,
      );
      host.push([screenCast(false, WINDOWS, false, { browserWindows: true })]);
      expect(
        within(screen.getByRole("radio", { name: "Browser: Meet" }))
          .getByRole("presentation")
          .getAttribute("src"),
      ).toBe("https://meet.example/icon.png");
      meet.remove();
      const windows = radiosNamed("Windows", [
        "Firefox: Notes",
        "Untitled window",
        "Browser: Meet",
        "Browser: Docs",
      ]);
      expect(windows.actual).toEqual(windows.expected);
      await userEvent.click(
        screen.getByRole("radio", { name: "Browser: Docs" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Share" }));

      expect(host.answers).toEqual([
        [
          5,
          PortalAnswer.ScreenCast([
            CastSource.BrowserWindow({ id: "8", title: "Docs" }),
          ]),
        ],
      ]);
    });

    it("shares the window picked when one before it closes", async () => {
      const docs = browserWindow("8", "Docs");
      const bank = browserWindow("9", "Bank");
      const { host, list } = listing([browserWindow("7", "Meet"), docs, bank]);
      host.push([screenCast(false, WINDOWS, false, { browserWindows: true })]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Browser: Docs" }),
      );
      list([docs, bank]);
      await userEvent.click(screen.getByRole("button", { name: "Share" }));

      expect(host.answers).toEqual([
        [
          5,
          PortalAnswer.ScreenCast([
            CastSource.BrowserWindow({ id: "8", title: "Docs" }),
          ]),
        ],
      ]);
    });

    it("shares nothing once the window picked closes", async () => {
      const bank = browserWindow("9", "Bank");
      const { host, list } = listing([browserWindow("8", "Docs"), bank]);
      host.push([screenCast(false, WINDOWS, false, { browserWindows: true })]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Browser: Docs" }),
      );
      list([bank]);

      expect(
        screen.queryByRole("radio", { checked: true }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Share" })).toBeDisabled();
    });

    it("shares only what is still open of several picked", async () => {
      const docs = browserWindow("8", "Docs");
      const bank = browserWindow("9", "Bank");
      const { host, list } = listing([browserWindow("7", "Meet"), docs, bank]);
      host.push([screenCast(true, WINDOWS, false, { browserWindows: true })]);
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Browser: Docs" }),
      );
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Browser: Meet" }),
      );
      list([docs, bank]);
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Firefox: Notes" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Share" }));

      expect(host.answers).toEqual([
        [
          5,
          PortalAnswer.ScreenCast([
            NOTES,
            CastSource.BrowserWindow({ id: "8", title: "Docs" }),
          ]),
        ],
      ]);
    });

    it("leave out the windows the shell shows as closed", () => {
      // "Messages" is an inbox's, kept running for its notifications.
      const host = new FakeHost();
      host.fake.set({
        browser: {
          windows: [browserWindow("7", "Meet"), browserWindow("8", "Messages")],
        },
      });
      render(
        <PortalDialogs
          closedBrowsers={["8"]}
          domicile={host.domicile}
          shownWindows={() => []}
        />,
      );
      host.push([screenCast(false, WINDOWS, false, { browserWindows: true })]);

      const windows = radiosNamed("Windows", [
        "Firefox: Notes",
        "Untitled window",
        "Browser: Meet",
      ]);
      expect(windows.actual).toEqual(windows.expected);
    });

    it("are not offered to an application that cannot take windows", () => {
      const host = new FakeHost();
      host.fake.set({ browser: { windows: [browserWindow("7", "Meet")] } });
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenCast(false, MONITORS)]);

      expect(
        screen.queryByRole("radio", { name: "Browser: Meet" }),
      ).not.toBeInTheDocument();
    });
  });

  describe("preview", () => {
    const shown = () => [
      ShownWindow.App("app-3", { height: 10, width: 20, x: 0, y: 5 }),
      ShownWindow.Browser("7", { height: 10, width: 30, x: 20, y: 5 }),
    ];
    const withDesk = () =>
      screenCast(
        true,
        [
          ...WINDOWS,
          CastSource.Monitor({
            description: "",
            name: "HDMI-A-1",
            size: [100, 50],
          }),
        ],
        false,
        { browserWindows: true, desk: FROZEN },
      );

    it("outlines each source picked on the desk, with its size", async () => {
      const host = new FakeHost();
      host.fake.set({ browser: { windows: [browserWindow("7", "Meet")] } });
      render(<PortalDialogs domicile={host.domicile} shownWindows={shown} />);
      host.push([withDesk()]);
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Firefox: Notes" }),
      );
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Browser: Meet" }),
      );
      await userEvent.click(screen.getByRole("checkbox", { name: "HDMI-A-1" }));

      const stage = screen.getByRole("figure");
      expect(stage).toHaveTextContent("40 × 20");
      expect(stage).toHaveTextContent("60 × 20");
      expect(stage).toHaveTextContent("100 × 100");
    });

    it("previews the source picked last when it is not on screen", async () => {
      const host = new FakeHost();
      host.fake.set({ browser: { windows: [browserWindow("2", "Docs")] } });
      render(
        <PortalDialogs
          domicile={host.with(previewing())}
          shownWindows={shown}
        />,
      );
      host.push([withDesk()]);
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Browser: Docs" }),
      );

      expect(
        await screen.findByRole("img", { name: "Browser: Docs" }),
      ).toHaveAttribute("src", "data:image/png;base64,2");
      await userEvent.click(screen.getByRole("checkbox", { name: "HDMI-A-1" }));
      expect(screen.getByRole("img", { name: "The desk" })).toBeInTheDocument();
    });

    it("shares a part dragged over a window that is not on screen", async () => {
      const host = new FakeHost();
      host.fake.set({ browser: { windows: [browserWindow("2", "Docs")] } });
      render(
        <PortalDialogs
          domicile={host.with(previewing())}
          shownWindows={shown}
        />,
      );
      host.push([withDesk()]);
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Browser: Docs" }),
      );
      loaded200x100(await screen.findByRole("img", { name: "Browser: Docs" }));
      const preview = drawnAtHalfSize(
        screen.getByRole("group", {
          name: "Drag to pick a part of the window",
        }),
      );
      fireEvent.pointerDown(preview, { clientX: 60, clientY: 30 });
      fireEvent.pointerMove(preview, { clientX: 20, clientY: 45 });
      fireEvent.pointerUp(preview, { clientX: 20, clientY: 45 });
      await userEvent.click(screen.getByRole("button", { name: "Share" }));

      expect(host.answers).toEqual([
        [
          5,
          PortalAnswer.ScreenCast([
            CastSource.BrowserWindow({
              area: { height: 31, width: 54, x: 13, y: 20 },
              id: "2",
              title: "Docs",
            }),
          ]),
        ],
      ]);
    });

    it("forgets a part dragged over a window that closes", async () => {
      const host = new FakeHost();
      host.fake.set({
        browser: {
          windows: [browserWindow("1", "Meet"), browserWindow("2", "Docs")],
        },
      });
      const domicile = host.with(previewing());
      const dialogs = () => (
        <PortalDialogs
          closedBrowsers={[]}
          domicile={domicile}
          shownWindows={shown}
        />
      );
      const { rerender } = render(dialogs());
      host.push([withDesk()]);
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Untitled window" }),
      );
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Browser: Docs" }),
      );
      loaded200x100(await screen.findByRole("img", { name: "Browser: Docs" }));
      const preview = drawnAtHalfSize(
        screen.getByRole("group", {
          name: "Drag to pick a part of the window",
        }),
      );
      fireEvent.pointerDown(preview, { clientX: 60, clientY: 30 });
      fireEvent.pointerMove(preview, { clientX: 20, clientY: 45 });
      fireEvent.pointerUp(preview, { clientX: 20, clientY: 45 });
      expect(screen.getByRole("figure")).toHaveTextContent("A part of");
      host.fake.set({ browser: { windows: [browserWindow("1", "Meet")] } });
      rerender(dialogs());

      expect(screen.getByRole("figure")).toHaveTextContent("Not on screen");
    });

    it("says when the source picked is not on screen", async () => {
      const host = new FakeHost();
      host.fake.set({ browser: { windows: [browserWindow("7", "Meet")] } });
      render(<PortalDialogs domicile={host.domicile} shownWindows={shown} />);
      host.push([withDesk()]);
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Untitled window" }),
      );

      expect(screen.getByRole("figure")).toHaveTextContent("Not on screen");
    });
  });

  describe("screens", () => {
    it("lists each screen by its panel over its name", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenCast(false, MONITORS)]);

      expect(screen.getByRole("dialog")).toHaveTextContent("Share a screen");
      const screens = radiosNamed("Screens", [
        "Dell Inc. DELL U3219Q",
        "drm-2",
      ]);
      expect(screens.actual).toEqual(screens.expected);
      expect(
        screen.queryByRole("group", { name: "Windows" }),
      ).not.toBeInTheDocument();
    });

    it("offers windows and screens together and shares from both", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenCast(true, [...WINDOWS, ...MONITORS])]);
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Firefox: Notes" }),
      );
      await userEvent.click(screen.getByRole("checkbox", { name: "drm-2" }));
      await userEvent.click(screen.getByRole("button", { name: "Share" }));

      expect(host.answers).toEqual([
        [5, PortalAnswer.ScreenCast([SECOND_SCREEN, NOTES])],
      ]);
    });

    it("picks one source across the groups unless the application asks for more", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenCast(false, [...WINDOWS, ...MONITORS])]);
      await userEvent.click(
        screen.getByRole("radio", { name: "Firefox: Notes" }),
      );
      await userEvent.click(screen.getByRole("radio", { name: "drm-2" }));
      await userEvent.click(screen.getByRole("button", { name: "Share" }));

      expect(host.answers).toEqual([
        [5, PortalAnswer.ScreenCast([SECOND_SCREEN])],
      ]);
    });
  });

  describe("region", () => {
    it("is offered only when the application asks for one", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([screenCast()]);

      expect(
        screen.queryByRole("button", { name: "Select on screen" }),
      ).not.toBeInTheDocument();
    });

    it("shares an area dragged on the desk shot", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([
        screenCast(false, MONITORS, true, {
          desk: FROZEN,
        }),
      ]);
      const desk = drawnAtHalfSize(
        screen.getByRole("group", { name: "Drag to pick an area" }),
      );
      fireEvent.pointerDown(desk, { clientX: 60, clientY: 30 });
      fireEvent.pointerMove(desk, { clientX: 20, clientY: 45 });
      fireEvent.pointerUp(desk, { clientX: 20, clientY: 45 });
      await userEvent.click(screen.getByRole("button", { name: "Share" }));

      expect(host.answers).toEqual([
        [
          5,
          PortalAnswer.ScreenCast([
            CastSource.Region({ position: [0, 10], size: [41, 16] }),
          ]),
        ],
      ]);
    });

    it("picks the whole desk at first and shares it", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([
        screenCast(false, MONITORS, true, {
          desk: FROZEN,
        }),
      ]);

      expect(screen.getByRole("radio", { name: "Everything" })).toBeChecked();
      await userEvent.click(screen.getByRole("button", { name: "Share" }));
      expect(host.answers).toEqual([
        [
          5,
          PortalAnswer.ScreenCast([
            CastSource.Region({ position: [-10, 0], size: [150, 50] }),
          ]),
        ],
      ]);
    });

    // It is picked as the dialog opens, so a window checked would share all.
    it("shares only the window checked, not the whole desk too", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([
        screenCast(true, [...WINDOWS, ...MONITORS], true, { desk: FROZEN }),
      ]);
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Firefox: Notes" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Share" }));

      expect(host.answers).toEqual([[5, PortalAnswer.ScreenCast([NOTES])]]);
    });

    it("shares the whole desk alone, picked after a window", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([
        screenCast(true, [...WINDOWS, ...MONITORS], true, { desk: FROZEN }),
      ]);
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Firefox: Notes" }),
      );
      await userEvent.click(
        screen.getByRole("checkbox", { name: "Everything" }),
      );

      expect(
        screen.getByRole("checkbox", { name: "Firefox: Notes" }),
      ).not.toBeChecked();
      expect(
        screen.getByRole("checkbox", { name: "Everything" }),
      ).toBeChecked();
    });

    it("offers no whole desk when the application asks for no region", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([
        screenCast(false, MONITORS, false, {
          desk: FROZEN,
        }),
      ]);

      expect(
        screen.queryByRole("radio", { name: "Everything" }),
      ).not.toBeInTheDocument();
    });

    it("shares a source picked after an area was dragged", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([
        screenCast(false, MONITORS, true, {
          desk: FROZEN,
        }),
      ]);
      const desk = drawnAtHalfSize(
        screen.getByRole("group", { name: "Drag to pick an area" }),
      );
      fireEvent.pointerDown(desk, { clientX: 60, clientY: 30 });
      fireEvent.pointerUp(desk, { clientX: 20, clientY: 45 });
      await userEvent.click(screen.getByRole("radio", { name: "drm-2" }));
      await userEvent.click(screen.getByRole("button", { name: "Share" }));

      expect(host.answers).toEqual([
        [5, PortalAnswer.ScreenCast([SECOND_SCREEN])],
      ]);
    });

    it("cannot be dragged when the application asks for no region", () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      host.push([
        screenCast(false, MONITORS, false, {
          desk: FROZEN,
        }),
      ]);

      expect(
        screen.queryByRole("group", { name: "Drag to pick an area" }),
      ).not.toBeInTheDocument();
    });

    describe("selected on screen", () => {
      it("is offered beside the desk shot", () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([
          screenCast(false, MONITORS, true, {
            desk: FROZEN,
          }),
        ]);

        expect(
          screen.getByRole("button", { name: "Select on screen" }),
        ).toBeInTheDocument();
      });

      it("shares the area selected", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenCast(false, MONITORS, true)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        dragOnScreen([300, 200], [100, 50]);
        await userEvent.click(screen.getByRole("button", { name: "Share" }));

        expect(host.answers).toEqual([
          [
            5,
            PortalAnswer.ScreenCast([
              CastSource.Region({ position: [100, 50], size: [200, 150] }),
            ]),
          ],
        ]);
      });

      it("resizes the area by a corner", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenCast(false, MONITORS, true)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        dragOnScreen([100, 50], [300, 200]);
        const corner = cornerOf("top-left");
        fireEvent.pointerDown(corner, { clientX: 100, clientY: 50 });
        fireEvent.pointerMove(corner, { clientX: 120, clientY: 40 });
        fireEvent.pointerUp(corner, { clientX: 120, clientY: 40 });
        await userEvent.click(screen.getByRole("button", { name: "Share" }));

        expect(host.answers).toEqual([
          [
            5,
            PortalAnswer.ScreenCast([
              CastSource.Region({ position: [120, 40], size: [180, 160] }),
            ]),
          ],
        ]);
      });

      it("moves the area dragged from inside it", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenCast(false, MONITORS, true)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        dragOnScreen([100, 50], [300, 200]);
        const area = screen.getByRole("group", { name: "Selected area" });
        fireEvent.pointerDown(area, { clientX: 150, clientY: 100 });
        fireEvent.pointerMove(area, { clientX: 160, clientY: 130 });
        fireEvent.pointerUp(area, { clientX: 160, clientY: 130 });
        await userEvent.click(screen.getByRole("button", { name: "Share" }));

        expect(host.answers).toEqual([
          [
            5,
            PortalAnswer.ScreenCast([
              CastSource.Region({ position: [110, 80], size: [200, 150] }),
            ]),
          ],
        ]);
      });

      it("puts its buttons inside the area when there is no room below", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenCast(false, MONITORS, true)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        dragOnScreen([100, 50], [300, window.innerHeight - 10]);

        expect(
          screen.getByRole("toolbar", { name: "Selected area" }),
        ).toHaveAttribute("data-inside");
      });

      it("goes back to the picker", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenCast(false, MONITORS, true)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        dragOnScreen([300, 200], [100, 50]);
        await userEvent.click(screen.getByRole("button", { name: "Back" }));

        expect(
          await screen.findByRole("button", { name: "Select on screen" }),
        ).toBeInTheDocument();
        expect(host.answers).toEqual([]);
      });

      it("goes back to the picker on Escape", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenCast(false, MONITORS, true)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        await userEvent.keyboard("{Escape}");

        expect(
          await screen.findByRole("button", { name: "Select on screen" }),
        ).toBeInTheDocument();
        expect(host.answers).toEqual([]);
      });

      it("cancels", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenCast(false, MONITORS, true)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        dragOnScreen([300, 200], [100, 50]);
        await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

        expect(host.answers).toEqual([[5, PortalAnswer.Canceled()]]);
      });

      it("selects nothing with a click", async () => {
        const host = new FakeHost();
        render(<PortalDialogs domicile={host.domicile} />);
        host.push([screenCast(false, MONITORS, true)]);
        await userEvent.click(
          screen.getByRole("button", { name: "Select on screen" }),
        );
        dragOnScreen([300, 200], [300, 200]);

        expect(
          screen.queryByRole("button", { name: "Share" }),
        ).not.toBeInTheDocument();
      });
    });
  });

  describe("cast to a TV", () => {
    const TV: CastTarget = {
      id: "tv",
      mode: { height: 1080, refreshMhz: 60_000, width: 1920 },
      name: "Living Room TV",
      unreachable: undefined,
    };

    /** A backend whose casts wait on the portal; the TV never answers. */
    const backend: CastBackend = {
      appId: "",
      capturesOutput: false,
      send: () => new Promise(() => undefined),
      watchTargets: () => () => undefined,
    };

    const castRequest = (sources: readonly CastSource[]) => ({
      ...screenCast(false, sources),
      appId: "",
    });

    it("titles the picker for the TV a cast picks for", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      void casting(host.domicile).start(backend, TV, CastMode.Pick);
      await Promise.resolve();
      host.push([castRequest(MONITORS)]);

      expect(
        screen.getByRole("dialog", { name: "Cast to Living Room TV" }),
      ).not.toHaveTextContent("wants to record");
      expect(screen.getByRole("button", { name: "Cast" })).toBeInTheDocument();
    });

    it("answers an extended desk's request with its monitor, showing nothing", async () => {
      const host = new FakeHost();
      host.fake.set({
        displays: {
          list: [
            {
              adaptiveSync: "unsupported",
              hdr: "unsupported",
              height: 1080,
              modeHeight: 1080,
              modeWidth: 1920,
              name: "drm-2",
              peakLuminance: 0,
              refreshMhz: 60_000,
              scale: 1,
              sdrWhite: 0,
              transform: "normal",
              width: 1920,
              x: 0,
              y: 0,
            },
          ],
        },
      });
      const monitor = {
        addVirtual: () =>
          Promise.resolve(
            Ok<VirtualMonitor, SystemError>({
              ended: new Promise<never>(() => undefined),
              output: "drm-2",
              remove: () => undefined,
              resize: () => undefined,
            }),
          ),
      };
      const sent = Promise.withResolvers<void>();
      render(<PortalDialogs domicile={host.domicile} />);
      void casting(host.domicile, monitor).start(
        {
          ...backend,
          send: () => {
            sent.resolve();
            return new Promise(() => undefined);
          },
        },
        TV,
        CastMode.Extend,
      );
      await sent.promise;
      host.push([castRequest(MONITORS)]);

      expect(host.answers).toEqual([
        [5, PortalAnswer.ScreenCast([SECOND_SCREEN])],
      ]);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("leaves an application's request to its own picker", async () => {
      const host = new FakeHost();
      render(<PortalDialogs domicile={host.domicile} />);
      void casting(host.domicile).start(backend, TV, CastMode.Pick);
      await Promise.resolve();
      host.push([screenCast(false, MONITORS)]);

      expect(screen.getByRole("dialog")).toHaveTextContent("Share a screen");
    });
  });
});

describe("while the desktop is locked", () => {
  const camera = () => screen.queryByRole("dialog", { hidden: true });

  it("holds back a new question until the unlock, so what it reads is not refused", () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    act(() => {
      host.fake.set({ session: { locked: true } });
    });
    host.push([access(1)]);
    expect(camera()).toBeNull();

    act(() => {
      host.fake.set({ session: { locked: false } });
    });
    expect(camera()).toBeInTheDocument();
  });

  it("holds back a question that waited behind one withdrawn", () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([access(1), access(2, { title: "Use the microphone?" })]);
    act(() => {
      host.fake.set({ session: { locked: true } });
    });

    host.push([access(2, { title: "Use the microphone?" })]);

    expect(
      screen.queryByRole("heading", {
        hidden: true,
        name: "Use the microphone?",
      }),
    ).toBeNull();
  });

  it("keeps a question already up", () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([access(1)]);
    const asked = camera();

    act(() => {
      host.fake.set({ session: { locked: true } });
    });

    expect(asked).toBeInTheDocument();
    expect(camera()).toBe(asked);
  });
});

describe("region selection from the keyboard", () => {
  it("starts in the middle of the user's screen", async () => {
    const host = new FakeHost();
    render(
      <DisplayProvider source={TWO_SCREENS}>
        <PortalDialogs domicile={host.domicile} screen="right" />
      </DisplayProvider>,
    );
    host.push([screenCast(false, MONITORS, true)]);
    await userEvent.click(
      screen.getByRole("button", { name: "Select on screen" }),
    );
    await userEvent.keyboard("{Enter}");

    expect(screen.getByRole("group", { name: "Selected area" })).toHaveStyle({
      height: "540px",
      left: "2400px",
      top: "270px",
      width: "960px",
    });
  });
});

describe("region selection motion", () => {
  loadStylesheets();

  /** A screen cast asked for, on its region picker. */
  const picking = async () => {
    const host = new FakeHost();
    render(<PortalDialogs domicile={host.domicile} />);
    host.push([screenCast(false, MONITORS, true)]);
    await userEvent.click(
      screen.getByRole("button", { name: "Select on screen" }),
    );
    return screen.getByRole("application", { name: "Drag to select an area" });
  };

  it("snaps its corners into place on the bouncy spring once let go", async () => {
    const page = await picking();
    fireEvent.pointerDown(page, { clientX: 100, clientY: 50 });
    fireEvent.pointerMove(page, { clientX: 300, clientY: 200 });
    const corner = cornerOf("top-left");
    const held = globalThis.getComputedStyle(corner).transform;

    fireEvent.pointerUp(page, { clientX: 300, clientY: 200 });

    const { transform, transition } = globalThis.getComputedStyle(corner);
    expect(held).not.toBe(transform);
    expect(transition).toBe(springTransition("transform", "bouncy"));
  });

  it("springs its buttons in once let go", async () => {
    await picking();
    dragOnScreen([100, 50], [300, 200]);

    expect(
      globalThis.getComputedStyle(
        screen.getByRole("toolbar", { name: "Selected area" }),
      ).transition,
    ).toContain(springTransition("transform", "snappy"));
  });
});

const TWO_SCREENS = {
  displays: [
    { name: "left", position: [0, 0], scale: 1, size: [1920, 1080] },
    { name: "right", position: [1920, 0], scale: 1, size: [1920, 1080] },
  ],
  onDisplays: () => () => undefined,
} satisfies DisplaySource;

/** A directory watch stays open until the dialog releases it. */
const directoryWatch = (): Promise<Result<Watch, SystemError>> => {
  const stopped = Promise.withResolvers<Result<"stopped", SystemError>>();
  let controller: ReadableStreamDefaultController<Listened<string>>;
  const items = new ReadableStream<Listened<string>>({
    start: (opened) => {
      controller = opened;
    },
  });
  directoryWatches.push(stopped.promise);
  return Promise.resolve(
    Ok({
      ended: stopped.promise,
      items,
      stop: () => {
        controller.close();
        stopped.resolve(Ok("stopped"));
      },
    }),
  );
};

/** `property` moving on a `springs.*` token pair, as a computed `transition` reads. */
const springTransition = (
  property: string,
  spring: keyof typeof SPRINGS,
): string => {
  const { duration, easing } = springEasing(SPRINGS[spring]);
  return `${property} ${duration} ${easing}`;
};
