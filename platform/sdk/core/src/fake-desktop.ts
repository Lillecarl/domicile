// A desktop for a shell's tests, in the shell's own words: the test sets what
// `domicile` says, answers what the shell asks, and reads every call it made.
//
// ```ts
// const fake = new FakeDesktop();
// render(<Desktop domicile={fake.domicile} />);
// fake.appear("term", { title: "Terminal" });
// fake.set({ windows: { focused: "term" } });
// fake.emit("windows.focusrequest", "term");
// fake.answer("apps.installed", () => Ok([]));
// expect(fake.calls).toContainEqual(["windows.focus", "term"]);
// ```

import type { Result } from "@cprussin/option-result";
import { Err, Ok } from "@cprussin/option-result";

import type { WatchedMenu } from "./dbusmenu";
import type { BrowserProfile, BrowserWindow } from "./desktop/browser";
import { AppReuse } from "./desktop/browser";
import type { Domicile, DomicileListeners } from "./desktop/desktop";
import { DownloadState } from "./desktop/downloads";
import type { Listeners, On, Unsubscribe } from "./desktop/subscribe";
import type { ClientWindow } from "./desktop/windows";
import { routedSite } from "./routed-site";
import type { Listening, SystemError } from "./system";

type AnyFunction = (...args: never[]) => unknown;

/** `Domicile`'s namespaces, without its own `on`. */
type Namespaces = {
  [N in keyof Domicile as Domicile[N] extends AnyFunction
    ? never
    : N]: Domicile[N];
};
type NamespaceName = keyof Namespaces;

/** The attributes of namespace `N`. */
type StateOf<N extends NamespaceName> = {
  readonly [K in keyof Namespaces[N] as Namespaces[N][K] extends AnyFunction
    ? never
    : K]: Namespaces[N][K];
};

/** The methods of every namespace, each by its name on the desktop. */
type CallsOf<N extends NamespaceName> = {
  [K in keyof Namespaces[N] as K extends "on"
    ? never
    : Namespaces[N][K] extends AnyFunction
      ? `${N}.${K & string}`
      : never]: Namespaces[N][K] extends AnyFunction ? Namespaces[N][K] : never;
};
type AllOf<T> = (T extends unknown ? (each: T) => void : never) extends (
  each: infer All,
) => void
  ? All
  : never;
type DesktopCalls = AllOf<{ [N in NamespaceName]: CallsOf<N> }[NamespaceName]>;

/** A call a shell makes, such as `"windows.focus"`. */
export type CallName = keyof DesktopCalls;

type CallFunction<C extends CallName> = Extract<DesktopCalls[C], AnyFunction>;

/** One call a shell made: its name, then its arguments. */
export type DesktopCall = {
  [C in CallName]: readonly [C, ...Parameters<CallFunction<C>>];
}[CallName];

/**
 * How a test answers a call: with what the call resolves. One that throws
 * rejects it.
 */
export type Answer<C extends CallName> = (
  ...args: Parameters<CallFunction<C>>
) => Awaited<ReturnType<CallFunction<C>>> | ReturnType<CallFunction<C>>;

type ListenersOf<T> = T extends { on: On<infer L extends Listeners> }
  ? L
  : never;

/** Every event of the desktop, by its name there, as the listener it calls. */
type DesktopListeners = AllOf<
  {
    [N in NamespaceName]: {
      [E in keyof ListenersOf<
        Namespaces[N]
      > as `${N}.${E & string}`]: ListenersOf<Namespaces[N]>[E];
    };
  }[NamespaceName]
> &
  DomicileListeners;

/** An event a shell hears, such as `"windows.focusrequest"`. */
export type EventName = keyof DesktopListeners;

type EventArguments<E extends EventName> = Parameters<
  Extract<DesktopListeners[E], AnyFunction>
>;

/** What a test sets: any of the desktop's attributes, by namespace. */
export type DesktopState = {
  readonly [N in NamespaceName]?: Partial<StateOf<N>>;
};

/** How a call returns. */
enum Returns {
  /** Nothing. */
  Nothing,
  /** A promise of the answer. */
  Promise,
  /** A {@link WatchedMenu}. */
  Menu,
}

/** Every call, checked against `Domicile`'s types. */
const CALLS: {
  readonly [C in CallName]: ReturnType<CallFunction<C>> extends Promise<unknown>
    ? Returns.Promise
    : ReturnType<CallFunction<C>> extends WatchedMenu
      ? Returns.Menu
      : Returns.Nothing;
} = {
  "apps.defaults": Returns.Promise,
  "apps.icons": Returns.Promise,
  "apps.installed": Returns.Promise,
  "apps.names": Returns.Promise,
  "apps.openers": Returns.Promise,
  "apps.terminal": Returns.Promise,
  "browser.answerMessageBox": Returns.Nothing,
  "browser.answerPopupMenu": Returns.Nothing,
  "browser.changedExtensions": Returns.Promise,
  "browser.clickMatch": Returns.Promise,
  "browser.clickMenu": Returns.Nothing,
  "browser.close": Returns.Nothing,
  "browser.countMatches": Returns.Promise,
  "browser.discard": Returns.Nothing,
  "browser.elementAt": Returns.Promise,
  "browser.fetch": Returns.Promise,
  "browser.hintTargets": Returns.Promise,
  "browser.nextMatchCount": Returns.Promise,
  "browser.open": Returns.Nothing,
  "browser.openApp": Returns.Nothing,
  "browser.openPrivate": Returns.Nothing,
  "browser.pin": Returns.Promise,
  "browser.pressTarget": Returns.Promise,
  "browser.profileFor": Returns.Promise,
  "browser.reopen": Returns.Nothing,
  "browser.resetExtension": Returns.Promise,
  "browser.restoreClosed": Returns.Promise,
  "browser.setExtensionEnabled": Returns.Promise,
  "browser.setWindowState": Returns.Nothing,
  "browser.siteFor": Returns.Promise,
  "browser.stopSharing": Returns.Nothing,
  "capture.preview": Returns.Promise,
  "capture.screenRecord": Returns.Promise,
  "capture.screenshot": Returns.Promise,
  "clipboard.copy": Returns.Nothing,
  "clipboard.remove": Returns.Nothing,
  "config.overrides": Returns.Promise,
  "config.resetOverrides": Returns.Promise,
  "config.setOverride": Returns.Promise,
  "dbus.call": Returns.Promise,
  "dbus.match": Returns.Promise,
  "displays.addVirtual": Returns.Promise,
  "displays.asleep": Returns.Promise,
  "displays.setColorTemperature": Returns.Promise,
  "displays.sleep": Returns.Promise,
  "displays.wake": Returns.Promise,
  "downloads.cancel": Returns.Nothing,
  "downloads.clear": Returns.Nothing,
  "downloads.remove": Returns.Nothing,
  "effects.register": Returns.Promise,
  "extensions.activate": Returns.Nothing,
  "extensions.configure": Returns.Promise,
  "extensions.menu": Returns.Promise,
  "extensions.reserveKeys": Returns.Nothing,
  "extensions.runCommand": Returns.Nothing,
  "extensions.runMenuItem": Returns.Nothing,
  "extensions.setProfile": Returns.Nothing,
  "extensions.uninstall": Returns.Promise,
  "files.createDir": Returns.Promise,
  "files.read": Returns.Promise,
  "files.readDir": Returns.Promise,
  "files.readText": Returns.Promise,
  "files.search": Returns.Promise,
  "files.stat": Returns.Promise,
  "files.watch": Returns.Promise,
  "files.watchDevices": Returns.Promise,
  "files.write": Returns.Promise,
  "gestures.grab": Returns.Nothing,
  "gestures.ungrab": Returns.Nothing,
  "googleCast.cast": Returns.Promise,
  "googleCast.stop": Returns.Nothing,
  "keyboard.grab": Returns.Nothing,
  "keyboard.keymaps": Returns.Promise,
  "keyboard.screen": Returns.Promise,
  "keyboard.selectKeymap": Returns.Promise,
  "keyboard.switchShortcutsInhibitor": Returns.Promise,
  "keyboard.tapOnScreen": Returns.Promise,
  "keyboard.typeOnScreen": Returns.Promise,
  "keyboard.ungrab": Returns.Nothing,
  "notifications.dismiss": Returns.Nothing,
  "notifications.invoke": Returns.Nothing,
  "notifications.reply": Returns.Nothing,
  "pictureInPicture.act": Returns.Nothing,
  "pictureInPicture.resize": Returns.Nothing,
  "pictureInPicture.seek": Returns.Nothing,
  "pointer.confine": Returns.Promise,
  "pointer.follow": Returns.Nothing,
  "pointer.lend": Returns.Promise,
  "pointer.position": Returns.Promise,
  "pointer.warp": Returns.Nothing,
  "portals.agents": Returns.Promise,
  "portals.answer": Returns.Nothing,
  "portals.changeAgent": Returns.Nothing,
  "portals.discardRecording": Returns.Nothing,
  "portals.fireShortcut": Returns.Nothing,
  "portals.forgetAgent": Returns.Promise,
  "portals.pauseRecording": Returns.Nothing,
  "portals.resumeRecording": Returns.Nothing,
  "portals.stopCapturing": Returns.Nothing,
  "processes.launch": Returns.Nothing,
  "processes.run": Returns.Promise,
  "processes.spawn": Returns.Promise,
  "processes.terminal": Returns.Promise,
  "seats.answer": Returns.Nothing,
  "seats.giveBack": Returns.Nothing,
  "seats.takeOver": Returns.Nothing,
  "session.idleAfter": Returns.Promise,
  "session.idleBeforeBlanking": Returns.Promise,
  "session.idleHolds": Returns.Promise,
  "session.lock": Returns.Nothing,
  "session.unlock": Returns.Nothing,
  "session.unlockRefusals": Returns.Promise,
  "shell.answer": Returns.Promise,
  "shell.commands": Returns.Promise,
  "shell.links": Returns.Promise,
  "theme.captured": Returns.Nothing,
  "theme.set": Returns.Nothing,
  "tray.activate": Returns.Nothing,
  "tray.menu": Returns.Menu,
  "windows.bells": Returns.Promise,
  "windows.close": Returns.Nothing,
  "windows.fillLogin": Returns.Promise,
  "windows.focus": Returns.Nothing,
  "windows.focusShell": Returns.Nothing,
  "windows.loginForm": Returns.Promise,
  "windows.pointerConstrained": Returns.Nothing,
  "windows.requests": Returns.Promise,
  "windows.setBounds": Returns.Nothing,
  "windows.setStates": Returns.Promise,
  "windows.syncFrames": Returns.Nothing,
};

/** Every event, checked against `Domicile`'s types. */
const EVENTS: { readonly [E in EventName]: true } = {
  "appearance.change": true,
  "browser.change": true,
  "browser.memoryShort": true,
  "browser.profilesChange": true,
  "clipboard.change": true,
  compositorreplaced: true,
  "displays.change": true,
  "downloads.change": true,
  "effects.lost": true,
  "extensions.change": true,
  "extensions.commandPressed": true,
  "extensions.commands": true,
  "extensions.installed": true,
  "extensions.popup": true,
  "gestures.gesture": true,
  "googleCast.change": true,
  "keyboard.modifierschange": true,
  "keyboard.shortcut": true,
  "keyboard.shortcutrelease": true,
  "notifications.change": true,
  "pictureInPicture.change": true,
  "portals.change": true,
  "seats.change": true,
  "session.idlechange": true,
  "session.lockchange": true,
  "shell.optionschange": true,
  "theme.change": true,
  "theme.windowschange": true,
  "tray.change": true,
  "windows.change": true,
  "windows.focuschange": true,
  "windows.focusrequest": true,
};

/** Every attribute's event, checked against `Domicile`'s types. */
const CHANGED: {
  readonly [N in NamespaceName]: {
    readonly [K in keyof StateOf<N>]: `${N}.${keyof ListenersOf<Namespaces[N]> & string}`;
  };
} = {
  appearance: {
    accentColor: "appearance.change",
    highContrast: "appearance.change",
    reducedMotion: "appearance.change",
  },
  apps: {},
  browser: {
    profiles: "browser.profilesChange",
    views: "browser.change",
    windows: "browser.change",
  },
  capture: {},
  clipboard: { entries: "clipboard.change" },
  config: {},
  dbus: {},
  displays: { list: "displays.change" },
  downloads: { list: "downloads.change" },
  effects: {},
  extensions: {
    commands: "extensions.commands",
    installed: "extensions.installed",
    list: "extensions.change",
  },
  files: {},
  gestures: {},
  googleCast: { receivers: "googleCast.change" },
  keyboard: { modifiers: "keyboard.modifierschange" },
  notifications: { list: "notifications.change" },
  pictureInPicture: { videos: "pictureInPicture.change" },
  pointer: {},
  portals: {
    agentsFullControl: "portals.change",
    boundShortcuts: "portals.change",
    capturing: "portals.change",
    requests: "portals.change",
    wallpaper: "portals.change",
  },
  processes: {},
  seats: { list: "seats.change" },
  session: { idle: "session.idlechange", locked: "session.lockchange" },
  shell: { options: "shell.optionschange" },
  theme: { current: "theme.change", windows: "theme.windowschange" },
  tray: { items: "tray.change" },
  windows: { focused: "windows.focuschange", list: "windows.change" },
};

/**
 * What an attribute that is never undefined says before the compositor has
 * sent anything, checked against `Domicile`'s types.
 */
const INITIAL: AllOf<
  {
    [N in NamespaceName]: {
      readonly [K in keyof StateOf<N> as undefined extends StateOf<N>[K]
        ? never
        : `${N}.${K & string}`]: StateOf<N>[K];
    };
  }[NamespaceName]
> = {
  "appearance.highContrast": false,
  "appearance.reducedMotion": false,
  "googleCast.receivers": [],
  "pictureInPicture.videos": [],
  "windows.list": [],
};

/** A window as the desktop lists it before its client has sent anything. */
export const fakeWindow = (
  appId: string,
  fields: Partial<ClientWindow> = {},
): ClientWindow => ({
  alreadyOpen: false,
  anchor: undefined,
  appId,
  clientFrame: false,
  cursor: "default",
  cursorImage: undefined,
  desktopId: "",
  dialog: false,
  frame: 0,
  gid: undefined,
  grab: false,
  height: undefined,
  heldBy: undefined,
  inhibitsShortcuts: false,
  launchedFrom: undefined,
  maxHeight: undefined,
  maxWidth: undefined,
  minHeight: undefined,
  minWidth: undefined,
  parent: undefined,
  pid: undefined,
  pidfdInode: undefined,
  pointerConstraint: undefined,
  pointerRegion: undefined,
  sandboxAppId: undefined,
  sandboxEngine: undefined,
  sandboxed: undefined,
  sandboxInstanceId: undefined,
  title: "",
  toplevelId: undefined,
  transientFor: undefined,
  uid: undefined,
  urgent: false,
  width: undefined,
  x: undefined,
  y: undefined,
  ...fields,
});

/** A browser window as the desktop lists one that just opened at `url`. */
export const fakeBrowserWindow = (
  id: string,
  url: string,
  fields: Partial<BrowserWindow> = {},
): BrowserWindow => ({
  agent: undefined,
  appId: "",
  extensionWindow: undefined,
  height: 0,
  id,
  ignoresPointer: false,
  isApp: false,
  isCaptured: false,
  isDiscarded: false,
  isHidden: false,
  isPrivate: false,
  isShared: false,
  menu: undefined,
  menuBarAutoHide: false,
  menuBarVisible: true,
  messageBox: undefined,
  opener: undefined,
  parent: undefined,
  partition: "",
  pid: undefined,
  popupMenu: undefined,
  popupWindow: undefined,
  profile: undefined,
  shape: undefined,
  title: "",
  toplevelId: undefined,
  urgent: false,
  url,
  wantsFullscreen: false,
  wantsMaximized: false,
  wantsMinimized: false,
  width: 0,
  x: 0,
  y: 0,
  ...fields,
});

/** One listener of a {@link fakeListening}. */
type FakeListener<T> = {
  readonly listening: Listening<T>;
  readonly say: (item: T) => void;
  readonly end: (how: Result<"stopped", SystemError>) => void;
};

/**
 * What a call that listens hears, such as `windows.bells()`: `answer` the call
 * with it, then `say` each item. Each call listens on its own, as on the
 * desktop, so a page may listen twice, as React's strict mode does.
 */
export const fakeListening = <T>(): {
  /** The call's {@link FakeDesktop.answer}. */
  readonly answer: () => Result<Listening<T>, SystemError>;
  /** Everything listening hears it, or the next to listen if nothing is. */
  readonly say: (item: T) => void;
  /** Ends it for everything listening, as the desktop does when it breaks. */
  readonly fail: (error: SystemError) => void;
  /** Whether the shell listened, and no longer does. */
  readonly stopped: boolean;
} => {
  const listeners = new Set<FakeListener<T>>();
  let listened = false;
  let unheard: readonly T[] = [];
  return {
    answer: () => {
      const listener = fakeListener<T>(() => {
        listeners.delete(listener);
      });
      listeners.add(listener);
      listened = true;
      for (const item of unheard) {
        listener.say(item);
      }
      unheard = [];
      return Ok(listener.listening);
    },
    fail: (error) => {
      if (listeners.size === 0) {
        throw new Error("the shell is not listening, so nothing can break");
      } else {
        for (const listener of listeners) {
          listener.end(Err(error));
        }
      }
    },
    say: (item) => {
      if (listeners.size === 0) {
        unheard = [...unheard, item];
      } else {
        for (const listener of listeners) {
          listener.say(item);
        }
      }
    },
    get stopped() {
      return listened && listeners.size === 0;
    },
  };
};

const fakeListener = <T>(onEnd: () => void): FakeListener<T> => {
  const { controller, items } = openStream<T>();
  const ended = Promise.withResolvers<Result<"stopped", SystemError>>();
  let over = false;
  const end = (how: Result<"stopped", SystemError>) => {
    if (!over) {
      over = true;
      controller.close();
      ended.resolve(how);
      onEnd();
    }
  };
  return {
    end,
    listening: {
      ended: ended.promise,
      items,
      stop: () => {
        end(Ok("stopped"));
      },
    },
    say: (item) => {
      controller.enqueue(item);
    },
  };
};

const openStream = <T>() => {
  let opened: ReadableStreamDefaultController<T> | undefined;
  const items = new ReadableStream<T>({
    start: (controller) => {
      opened = controller;
    },
  });
  if (opened === undefined) {
    throw new Error("a ReadableStream started without its controller");
  } else {
    return { controller: opened as ReadableStreamDefaultController<T>, items };
  }
};

/** A call the shell is waiting on. */
type Waiting = { readonly name: string; readonly settle: () => void };

export class FakeDesktop {
  /**
   * Every call the shell made, in order: its name on the desktop, then its
   * arguments, without the options it left out.
   */
  readonly calls: DesktopCall[] = [];

  /** What the shell is handed as its desktop. */
  readonly domicile: Domicile;

  readonly #answers = new Map<string, AnyFunction>();
  readonly #closedBrowsers = new Map<string, BrowserWindow>();
  /** Each event's listeners, one entry for each time one subscribed. */
  readonly #listeners = new Map<string, Set<{ readonly heard: AnyFunction }>>();
  readonly #state = new Map<string, unknown>(Object.entries(INITIAL));
  #browsersOpened = 0;
  #waiting: readonly Waiting[] = [];

  constructor() {
    this.domicile = this.#build();
    this.#actAsTheDesk();
  }

  /**
   * Sets what `domicile` says, by namespace, then says each change its events
   * owe, once.
   */
  set(changes: DesktopState): void {
    const events = new Set<string>();
    for (const [namespace, attributes] of Object.entries(changes)) {
      for (const [name, value] of Object.entries(attributes)) {
        const attribute = attributeOf(namespace, name);
        this.#state.set(attribute.path, value);
        events.add(attribute.changed);
      }
    }
    for (const event of events) {
      this.#say(event, []);
    }
  }

  /** Says a moment to the shell, such as `"windows.focusrequest"`. */
  emit<E extends EventName>(event: E, ...args: EventArguments<E>): void {
    this.#say(event, args);
  }

  /**
   * The user pressed `chord`, such as `"Meta+Return"`, which the shell grabbed:
   * a `keyboard.shortcut` with its modifiers held. `keycode` is 0 unless given.
   */
  press(chord: string, keycode = 0): void {
    const keys = chord.split("+");
    this.emit("keyboard.shortcut", {
      altKey: keys.includes("Alt"),
      chord,
      ctrlKey: keys.includes("Ctrl"),
      keycode,
      metaKey: keys.includes("Meta"),
      shiftKey: keys.includes("Shift"),
    });
  }

  /**
   * Answers `call` from now on, and the calls of it still waiting. A call that
   * resolves something waits until it is answered. Give one that answers
   * nothing, such as `"windows.close"`, what the desk does for it.
   */
  answer<C extends CallName>(call: C, answer: Answer<C>): void {
    this.#answers.set(call, answer);
    const answered = this.#waiting.filter(({ name }) => name === call);
    this.#waiting = this.#waiting.filter(({ name }) => name !== call);
    for (const { settle } of answered) {
      settle();
    }
  }

  /** A window opened: the end of `windows.list`. */
  appear(appId: string, fields: Partial<ClientWindow> = {}): void {
    this.set({
      windows: {
        list: [
          ...this.domicile.windows.list.filter(
            (window) => window.appId !== appId,
          ),
          fakeWindow(appId, fields),
        ],
      },
    });
  }

  /** What the compositor says of a window that is open. */
  change(appId: string, fields: Partial<ClientWindow>): void {
    const { list } = this.domicile.windows;
    mustBeOpen(list, "window", ({ appId: id }) => id === appId, appId);
    this.set({
      windows: {
        list: list.map((window) =>
          window.appId === appId ? { ...window, ...fields } : window,
        ),
      },
    });
  }

  /** A window closed. */
  close(appId: string): void {
    const { list } = this.domicile.windows;
    mustBeOpen(list, "window", ({ appId: id }) => id === appId, appId);
    this.set({
      windows: { list: list.filter((window) => window.appId !== appId) },
    });
  }

  /**
   * A browser window opened at `url`, as for a link or `domicile open`: the
   * end of `browser.windows`, or of `browser.views` with a `parent`. Ids count
   * up from `"1"`. Without a `profile`, it is in the one the desk picks: none
   * with `isApp`, else the default one, or the default private one with
   * `isPrivate`. A desk with no profiles set has `"default"` and `"private"`.
   */
  openBrowser(
    url: string,
    fields: Partial<Omit<BrowserWindow, "id" | "url">> = {},
  ): void {
    this.#browsersOpened += 1;
    const opened = fakeBrowserWindow(this.#browsersOpened.toString(), url, {
      profile:
        fields.isApp === true
          ? undefined
          : this.#defaultProfile(fields.isPrivate === true),
      ...fields,
    });
    this.#setBrowsers([...this.#browsers(), opened]);
  }

  /** What the engine says of a browser window or view that is open. */
  changeBrowser(id: string, fields: Partial<BrowserWindow>): void {
    mustBeOpen(
      this.#browsers(),
      "browser window",
      (each) => each.id === id,
      id,
    );
    this.#setBrowsers(
      this.#browsers().map((window) =>
        window.id === id ? { ...window, ...fields } : window,
      ),
    );
  }

  /** A browser window or view closed. `browser.restoreClosed` reopens it. */
  closeBrowser(id: string): void {
    const closed = mustBeOpen(
      this.#browsers(),
      "browser window",
      (each) => each.id === id,
      id,
    );
    this.#closedBrowsers.set(id, closed);
    this.#setBrowsers(this.#browsers().filter((window) => window.id !== id));
  }

  /** The calls the desk carries out whatever the shell, until answered. */
  #actAsTheDesk(): void {
    this.answer(
      "browser.open",
      (url, { partition = "", profile = "" } = {}) => {
        this.openBrowser(url, {
          partition,
          ...(profile === "" ? {} : { profile }),
        });
      },
    );
    this.answer("browser.openPrivate", (url) => {
      this.openBrowser(url, { isPrivate: true });
    });
    this.answer(
      "browser.openApp",
      (url, { id = "", profile = "", reuse } = {}) => {
        const open =
          id === "" || (reuse ?? AppReuse.New) === AppReuse.New
            ? undefined
            : this.domicile.browser.windows?.find(({ appId }) => appId === id);
        if (open === undefined) {
          // In a profile, as a site's app window is. The fake routes no site.
          this.openBrowser(url, {
            appId: id,
            isApp: true,
            profile: profile === "" ? this.#defaultProfile(false) : profile,
          });
        } else if (reuse === AppReuse.Navigate) {
          this.changeBrowser(open.id, { url });
        }
      },
    );
    this.answer("browser.reopen", (id, profile) => {
      this.#changeIfOpen(id, { profile });
    });
    this.answer("browser.discard", (id) => {
      this.#changeIfOpen(id, { isDiscarded: true });
    });
    this.answer("browser.stopSharing", (id) => {
      this.#changeIfOpen(id, { isCaptured: false, isShared: false });
    });
    this.answer("browser.close", (id) => {
      if (this.#browsers().some((window) => window.id === id)) {
        this.closeBrowser(id);
      }
    });
    this.answer("browser.restoreClosed", (id) => {
      const closed = this.#closedBrowsers.get(id);
      if (closed === undefined) {
        return undefined;
      } else {
        this.#closedBrowsers.delete(id);
        const { appId, isApp, partition, profile, url } = closed;
        this.openBrowser(url, { appId, isApp, partition, profile });
        return this.#browsersOpened.toString();
      }
    });
    this.answer("browser.siteFor", (url) => routedSite(url, this.#profiles()));
    this.answer("browser.pin", (site, profile) => {
      this.#pin(site, profile);
    });
    this.answer("browser.setExtensionEnabled", (profile, id, enabled) => {
      this.#switchExtension(profile, id, enabled);
    });
    this.answer("downloads.clear", () => {
      this.set({
        downloads: {
          list: this.domicile.downloads.list?.filter(
            ({ state }) => state === DownloadState.InProgress,
          ),
        },
      });
    });
    this.answer("tray.menu", () => ({
      aboutToShow: () => unanswered(),
      click: () => unanswered(),
      stop: () => undefined,
    }));
  }

  /** Every browser window, then every view. */
  #browsers(): readonly BrowserWindow[] {
    return [
      ...(this.domicile.browser.windows ?? []),
      ...(this.domicile.browser.views ?? []),
    ];
  }

  #setBrowsers(browsers: readonly BrowserWindow[]): void {
    this.set({
      browser: {
        views: browsers.filter(({ parent }) => parent !== undefined),
        windows: browsers.filter(({ parent }) => parent === undefined),
      },
    });
  }

  /** For a shell's call, which may name a window that just closed. */
  #changeIfOpen(id: string, fields: Partial<BrowserWindow>): void {
    if (this.#browsers().some((window) => window.id === id)) {
      this.changeBrowser(id, fields);
    }
  }

  #profiles(): readonly BrowserProfile[] {
    return this.domicile.browser.profiles ?? [];
  }

  #defaultProfile(isPrivate: boolean): string {
    return isPrivate
      ? (this.#profiles().find((each) => each.isDefaultPrivate)?.id ??
          "private")
      : (this.#profiles().find((each) => each.isDefault)?.id ?? "default");
  }

  /** Out of every profile's `pinnedSites`, then into `id`'s unless default. */
  #pin(site: string, id: string): void {
    const profiles = this.#profiles();
    if (profiles.some(({ configSites }) => configSites.includes(site))) {
      throw new DOMException(
        `the desk's config opens ${site}; only the config changes that`,
        "OperationError",
      );
    } else {
      this.set({
        browser: {
          profiles: profiles.map((profile) => {
            const others = profile.pinnedSites.filter((each) => each !== site);
            return {
              ...profile,
              pinnedSites:
                profile.id === id && !profile.isDefault
                  ? [...others, site]
                  : others,
            };
          }),
        },
      });
    }
  }

  #switchExtension(id: string, extension: string, enabled: boolean): void {
    const profiles = this.#profiles();
    const profile = profiles.find((each) => each.id === id);
    if (profile?.extensions.includes(extension) === true) {
      const others = profile.enabledExtensions.filter(
        (each) => each !== extension,
      );
      this.set({
        browser: {
          profiles: profiles.map((each) =>
            each === profile
              ? {
                  ...each,
                  enabledExtensions: enabled ? [...others, extension] : others,
                }
              : each,
          ),
        },
      });
    } else {
      throw new DOMException(
        `no extension ${extension} is installed`,
        "OperationError",
      );
    }
  }

  #say(event: string, args: readonly unknown[]): void {
    for (const { heard } of [...(this.#listeners.get(event) ?? [])]) {
      heard(...(args as never[]));
    }
  }

  /** `Domicile` out of {@link CALLS} and {@link CHANGED}, which it matches. */
  #build(): Domicile {
    const namespaces = Object.fromEntries(
      Object.entries(CHANGED).map(([namespace, attributes]) => [
        namespace,
        this.#buildNamespace(`${namespace}.`, Object.keys(attributes)),
      ]),
    );
    return { ...namespaces, on: this.#on("") } as unknown as Domicile;
  }

  #buildNamespace(prefix: string, attributes: readonly string[]): object {
    const calls = Object.entries(CALLS).filter(([call]) =>
      call.startsWith(prefix),
    );
    return Object.defineProperties(
      {},
      Object.fromEntries([
        ...attributes.map((name) => [
          name,
          { enumerable: true, get: () => this.#state.get(`${prefix}${name}`) },
        ]),
        ...calls.map(([call, returns]) => [
          call.slice(prefix.length),
          {
            enumerable: true,
            value: (...args: unknown[]) => this.#called(call, returns, args),
          },
        ]),
        ["on", { enumerable: true, value: this.#on(prefix) }],
      ]),
    );
  }

  /** The `on` of the namespace `prefix` names, or the desktop's own for `""`. */
  #on(prefix: string) {
    const types = Object.keys(EVENTS)
      .filter((event) => event.slice(0, event.indexOf(".") + 1) === prefix)
      .map((event) => event.slice(prefix.length));
    return (type: string, heard: AnyFunction): Unsubscribe => {
      if (types.includes(type)) {
        const event = `${prefix}${type}`;
        const listeners = this.#listeners.get(event) ?? new Set();
        const listener = { heard };
        listeners.add(listener);
        this.#listeners.set(event, listeners);
        return () => {
          listeners.delete(listener);
        };
      } else {
        throw new TypeError(
          `no event ${type} here; there is ${types.join(", ")}`,
        );
      }
    };
  }

  #called(name: string, returns: Returns, args: readonly unknown[]): unknown {
    const given = args.slice(
      0,
      args.findLastIndex((argument) => argument !== undefined) + 1,
    );
    this.calls.push([name, ...given] as unknown as DesktopCall);
    const answered = () => this.#answers.get(name)?.(...(given as never[]));
    if (returns === Returns.Promise) {
      return new Promise((resolve) => {
        const settle = () => {
          resolve(
            // Inside a promise, so an answer that throws rejects the call.
            Promise.resolve().then(answered),
          );
        };
        if (this.#answers.has(name)) {
          settle();
        } else {
          this.#waiting = [...this.#waiting, { name, settle }];
        }
      });
    } else {
      return answered();
    }
  }
}

/** An attribute's path on the desktop, and the event that says it changed. */
const attributeOf = (namespace: string, name: string) => {
  const attributes: Readonly<Record<string, string>> | undefined =
    CHANGED[namespace as NamespaceName];
  const changed = attributes?.[name];
  if (changed === undefined) {
    throw new Error(`the desktop has no ${namespace}.${name} to set`);
  } else {
    return { changed, path: `${namespace}.${name}` };
  }
};

const unanswered = <T>(): Promise<T> => new Promise(() => undefined);

/** The open one of `list` that `is` says, or throws that there is none. */
const mustBeOpen = <T>(
  list: readonly T[],
  what: string,
  is: (each: T) => boolean,
  id: string,
): T => {
  const open = list.find(is);
  if (open === undefined) {
    throw new Error(`no ${what} "${id}" is open`);
  } else {
    return open;
  }
};
