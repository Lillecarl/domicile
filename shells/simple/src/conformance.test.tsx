// What this shell answers of everything the desktop asks a shell, keyed by the
// SDK's own lists: the host's events, the portal kinds, the window requests,
// the pointer constraints and the page asks a `<webview>` fires. A new member
// of any of them fails `test:types` here until it is classified, and each
// classification is checked against the shell below.

import { describe, expect, it } from "bun:test";
import type { DomicileHostEventMap } from "@domicile-desktop/sdk/domicile-host";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import type { PointerConstraint } from "@domicile-desktop/sdk/pointer-constraint";
import { PortalKind } from "@domicile-desktop/sdk/portal";
import type {} from "@domicile-desktop/sdk/webview-element";
import { WindowRequestKind } from "@domicile-desktop/sdk/window-state";
import { FakeDomicile } from "@domicile-desktop/sdk-react/fake-domicile";
import { act, render } from "@testing-library/react";

import { Shell } from "./Shell";

enum AnswerKind {
  Notice,
  Shell,
  Library,
  Engine,
  Unanswered,
}

const Answer = {
  /** The engine answers it when the shell does not listen. */
  Engine: () => ({ kind: AnswerKind.Engine as const }),
  /** A library `Shell.tsx` mounts answers it, for every kind it has. */
  Library: (name: string) => ({ kind: AnswerKind.Library as const, name }),
  /** Says what changed, or answers the shell's own call: nothing to answer. */
  Notice: () => ({ kind: AnswerKind.Notice as const }),
  /** The shell answers it; `test` names the case in `Shell.test.tsx` that shows it. */
  Shell: (test: string) => ({ kind: AnswerKind.Shell as const, test }),
  /** Nothing answers it here, for the reason given. */
  Unanswered: (why: string) => ({ kind: AnswerKind.Unanswered as const, why }),
};

type Answer = ReturnType<(typeof Answer)[keyof typeof Answer]>;

/** The asks a page makes of the `<webview>` it is in. */
type PageAsk = Extract<keyof HTMLElementEventMap, `domicile-${string}`>;

/** Why nothing answers a page: checked by "draws no browser window". */
const NO_BROWSER_WINDOWS =
  "shell-simple draws no `<webview>`, so no page is shown to ask anything";

/** Why nothing answers a window request: checked by "hears no window requests". */
const NO_WINDOW_REQUESTS =
  "shell-simple places windows only by Alt-drag and never hears window requests";

const HOST_EVENTS: Record<keyof DomicileHostEventMap, Answer> = {
  appearancechanged: Answer.Notice(),
  browsermemoryshort: Answer.Engine(),
  browserprofileschanged: Answer.Notice(),
  browserwindowschanged: Answer.Unanswered(NO_BROWSER_WINDOWS),
  castsinkschanged: Answer.Notice(),
  clipboardchanged: Answer.Notice(),
  compositorreplaced: Answer.Notice(),
  configoverrides: Answer.Notice(),
  displayschanged: Answer.Notice(),
  downloadschanged: Answer.Notice(),
  extensioncommandpressed: Answer.Engine(),
  extensioncommandschanged: Answer.Notice(),
  extensionpopuprequested: Answer.Unanswered(
    "shell-simple draws no extension actions, so it has no popup to open",
  ),
  extensionschanged: Answer.Notice(),
  focusedwindowchanged: Answer.Notice(),
  focusrequested: Answer.Unanswered(
    "shell-simple gives the keyboard to a window it opens or the user clicks; leaving a client's own ask refuses it",
  ),
  gesture: Answer.Notice(),
  idlechanged: Answer.Notice(),
  installedextensionschanged: Answer.Notice(),
  lockedchanged: Answer.Shell(
    "asks for the passphrase while the desktop is locked, and offers it",
  ),
  modifierschanged: Answer.Notice(),
  notificationschanged: Answer.Unanswered(
    "shell-simple shows no notifications; they stay in `domicile.notifications`",
  ),
  pictureinpicturevideoschanged: Answer.Unanswered(NO_BROWSER_WINDOWS),
  portalrequests: Answer.Library("PortalDialogs"),
  seatschanged: Answer.Notice(),
  shadereffectlost: Answer.Notice(),
  shelloptionschanged: Answer.Notice(),
  shortcut: Answer.Notice(),
  shortcutrelease: Answer.Notice(),
  system: Answer.Notice(),
  themechanged: Answer.Notice(),
  traychanged: Answer.Notice(),
  watchedpointerchanged: Answer.Notice(),
  windowschanged: Answer.Shell(
    "mounts a window for a client the host announced, at the size it committed",
  ),
  windowsthemechanged: Answer.Notice(),
};

const PORTAL_KINDS: Record<PortalKind, Answer> = {
  [PortalKind.Access]: Answer.Library("PortalDialogs"),
  [PortalKind.AppChooser]: Answer.Library("PortalDialogs"),
  [PortalKind.FileChooser]: Answer.Library("PortalDialogs"),
  [PortalKind.Inhibit]: Answer.Notice(),
  [PortalKind.RemoteDesktop]: Answer.Library("PortalDialogs"),
  [PortalKind.InputCapture]: Answer.Library("PortalDialogs"),
  [PortalKind.DynamicLauncher]: Answer.Library("PortalDialogs"),
  [PortalKind.Usb]: Answer.Library("PortalDialogs"),
  [PortalKind.Account]: Answer.Library("PortalDialogs"),
  [PortalKind.GlobalShortcuts]: Answer.Library("PortalDialogs"),
  [PortalKind.Wallpaper]: Answer.Library("PortalDialogs"),
  [PortalKind.ScreenCast]: Answer.Library("PortalDialogs"),
  [PortalKind.Print]: Answer.Library("PortalDialogs"),
  [PortalKind.Screenshot]: Answer.Library("PortalDialogs"),
  [PortalKind.PickColor]: Answer.Library("PortalDialogs"),
  [PortalKind.Agent]: Answer.Library("PortalDialogs"),
  [PortalKind.Unknown]: Answer.Library("PortalDialogs"),
};

const WINDOW_REQUESTS: Record<WindowRequestKind, Answer> = {
  [WindowRequestKind.Maximize]: Answer.Unanswered(NO_WINDOW_REQUESTS),
  [WindowRequestKind.Unmaximize]: Answer.Unanswered(NO_WINDOW_REQUESTS),
  [WindowRequestKind.Fullscreen]: Answer.Unanswered(NO_WINDOW_REQUESTS),
  [WindowRequestKind.Unfullscreen]: Answer.Unanswered(NO_WINDOW_REQUESTS),
  [WindowRequestKind.Minimize]: Answer.Unanswered(NO_WINDOW_REQUESTS),
  [WindowRequestKind.Move]: Answer.Unanswered(NO_WINDOW_REQUESTS),
  [WindowRequestKind.Resize]: Answer.Unanswered(NO_WINDOW_REQUESTS),
};

const POINTER_CONSTRAINTS: Record<PointerConstraint, Answer> = {
  confine: Answer.Shell("confines it to the focused window whose client asked"),
  lock: Answer.Shell("locks it for the focused window whose client asked"),
};

const PAGE_ASKS: Record<PageAsk, Answer> = {
  "domicile-context-menu": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-device-request": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-dialog": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-external-app": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-file-chooser": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-guest-keydown": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-guest-keyup": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-identity": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-permission-request": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-picker": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-prompt": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-sign-in": Answer.Unanswered(NO_BROWSER_WINDOWS),
  "domicile-will-navigate": Answer.Unanswered(NO_BROWSER_WINDOWS),
};

const ALL: readonly Answer[] = [
  ...Object.values(HOST_EVENTS),
  ...Object.values(PORTAL_KINDS),
  ...Object.values(WINDOW_REQUESTS),
  ...Object.values(POINTER_CONSTRAINTS),
  ...Object.values(PAGE_ASKS),
];

describe("what shell-simple answers", () => {
  it("shows each answer it claims in a test of its own", async () => {
    const tests = await Bun.file(
      new URL("Shell.test.tsx", import.meta.url),
    ).text();
    const missing = ALL.flatMap((answer) =>
      answer.kind === AnswerKind.Shell && !tests.includes(`"${answer.test}"`)
        ? [answer.test]
        : [],
    );
    expect(missing).toStrictEqual([]);
  });

  it("mounts each library it leaves an answer to", async () => {
    const shell = await Bun.file(new URL("Shell.tsx", import.meta.url)).text();
    const missing = ALL.flatMap((answer) =>
      answer.kind === AnswerKind.Library && !shell.includes(`<${answer.name}`)
        ? [answer.name]
        : [],
    );
    expect(missing).toStrictEqual([]);
  });

  it("draws no browser window", () => {
    const fake = new FakeDomicileHost();
    render(
      <FakeDomicile fake={fake}>
        <Shell />
      </FakeDomicile>,
    );
    act(() => {
      fake.openBrowser("https://example.com/", { profile: "default" });
    });
    expect(document.querySelector("webview")).toBeNull();
  });

  it("hears no window requests", () => {
    const fake = new FakeDomicileHost();
    render(
      <FakeDomicile fake={fake}>
        <Shell />
      </FakeDomicile>,
    );
    expect(
      fake.calls.filter((call) =>
        JSON.stringify(call).includes("window_requests"),
      ),
    ).toStrictEqual([]);
  });
});
