// The Electron host's whole start but its hand-offs of host power: it reads
// the app, builds its `electron` module, connects it to the desktop and the
// engine, and says what main.ts does around the app's own main. main.ts makes
// the hand-offs (host-hand-offs.ts) between these steps; nothing here gets
// host power, so the security gate reads this file as any other.
// First: before any module makes a schema.
import "./zod-without-eval";

import { statSync } from "node:fs";
import { access, mkdir, readFile } from "node:fs/promises";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { readAppPackage } from "./app-package";
import { watchAccentColor, watchAppearance } from "./appearance";
import { connectSystemBus } from "./bus";
import {
  connectDesktop,
  runCommand,
  runCommandSync,
  subscribeDisplaysAndStatus,
} from "./desktop";
import { createApp } from "./electron/app";
import { createAutoUpdater } from "./electron/auto-updater";
import { createBrowserWindow } from "./electron/browser-window";
import { ClipboardItem, createClipboard } from "./electron/clipboard";
import type { InstanceType } from "./electron/complete";
import { completeElectron, completeInstances } from "./electron/complete";
import { createCrashReporter } from "./electron/crash-reporter";
import { desktopCapturer } from "./electron/desktop-capturer";
import { createDialog } from "./electron/dialog";
import { createDownloads } from "./electron/downloads";
import { createGlobalShortcut } from "./electron/global-shortcut";
import { createIpcMain } from "./electron/ipc-main";
import type { MenuEntry } from "./electron/menu";
import { createMenu } from "./electron/menu";
import type { RoleWindow } from "./electron/menu-roles";
import { windowRoles } from "./electron/menu-roles";
import { boxWindow, createMessageBoxes } from "./electron/message-boxes";
import {
  MessageChannelMain,
  MessagePortMain,
} from "./electron/message-port-main";
import { nativeImage } from "./electron/native-image";
import type { Appearance } from "./electron/native-theme";
import { createNativeTheme } from "./electron/native-theme";
import { createNet } from "./electron/net";
import { closeOnLook, createNotification } from "./electron/notification";
import { createPermissions } from "./electron/permissions";
import type { DesktopStatus } from "./electron/power";
import { createPowerMonitor, createPowerSaveBlocker } from "./electron/power";
import { createProtocols } from "./electron/protocol";
import { createSafeStorage, selectBackend } from "./electron/safe-storage";
import { createSchemeRegistration } from "./electron/schemes";
import type { ListedDisplay } from "./electron/screen";
import { createScreen } from "./electron/screen";
import { createSessions, learnStoragePath } from "./electron/session";
import { createSessionCalls } from "./electron/session-calls";
import { createShell } from "./electron/shell";
import { createSignIns } from "./electron/sign-ins";
import { createSystemPreferences } from "./electron/system-preferences";
import { TouchBar } from "./electron/touch-bar";
import { createContentTracing, createNetLog } from "./electron/tracing";
import { createTrash } from "./electron/trash";
import { createTray } from "./electron/tray";
import {
  createUserAgentFallback,
  electronUserAgent,
} from "./electron/user-agent";
import {
  createUtilityProcess,
  UtilityProcess,
} from "./electron/utility-process";
import { ELECTRON_VERSION } from "./electron/version";
import { createWebRequests } from "./electron/web-request";
import { createWebSocket } from "./electron/web-socket";
import { connectEngine, connectEngineWhenUp } from "./engine";
import type { Environment } from "./environment";
import { readEnvironment } from "./environment";
import { Priority, say } from "./journal";
import { connectLoginManager } from "./login-manager";
import { mirrorResources } from "./mirror";
import { electronPaths } from "./paths";
import { quirksOf } from "./quirks";
import { filesImportingHooks } from "./scripts-importing-hooks";
import { ringBell, waylandSocket } from "./wayland-bell";

/**
 * A window as the app's menus hand it to a click and pop up over: one of its
 * windows.
 */
type MenuWindow = RoleWindow & {
  readonly popupMenu: (
    entries: readonly MenuEntry[],
    at: { x: number; y: number } | undefined,
    closed: (command: number) => void,
  ) => () => void;
};

/**
 * How long an app started with the desktop waits for the engine to listen.
 */
const ENGINE_WAIT = 60_000;

/** What main.ts needs to hand the app host power and run its main. */
export type PreparedApp = {
  /** The app's resources, mirrored, which its process members name. */
  readonly mirror: string;
  /** The app's files that import `node:module`'s hooks. */
  readonly moduleHooks: Awaited<ReturnType<typeof filesImportingHooks>>;
  /** The app's package, whose `main` runs. */
  readonly pkg: { readonly main: string };
  /** Readies the process for the app's main: its versions, argv and data directory. */
  readonly beforeMain: () => Promise<void>;
  /** Tells the desktop and the engine the app's main has run. */
  readonly afterMain: () => void;
};

/**
 * Starts the host for `electron-host <resources> [arguments…]` up to the
 * app's main.
 */
export const prepareApp = async ([
  resources,
  ...args
]: string[]): Promise<PreparedApp> => {
  if (resources === undefined) {
    throw new Error("usage: electron-host <resources directory> [arguments…]");
  } else {
    const home = homedir();
    const env = readEnvironment();
    const cache = join(
      env.XDG_CACHE_HOME ?? join(home, ".cache"),
      "domicile/electron",
    );
    const mirror = (await mirrorResources(resources, cache)).match({
      Err: fail,
      Ok: (path) => path,
    });
    const appPath = await appDirectory(mirror);
    const pkg = (await readAppPackage(appPath)).match({
      Err: fail,
      Ok: (value) => value,
    });
    const { needsOwnElectron } = quirksOf(pkg.name);
    if (needsOwnElectron !== undefined) {
      unsupported(`${pkg.productName} ${needsOwnElectron}`);
    }
    // Read while the host connects to the engine and the desktop, which
    // answer meanwhile: on an app's first start this reads every script it
    // ships (VSCodium's 2,400), and the list is wanted only before its main.
    const moduleHooksFound = filesImportingHooks(mirror);
    // Not unhandled while it waits: awaited, and so thrown, below.
    moduleHooksFound.catch(() => undefined);
    const configHome = env.XDG_CONFIG_HOME ?? join(home, ".config");
    // How this host was started, so `app.relaunch` can start it again.
    const host = [process.execPath, ...process.argv.slice(1, 3)];
    const { app, hooks, markReady, ...appEvents } = createApp({
      appPath,
      env,
      paths: electronPaths({
        env,
        execPath: process.execPath,
        home,
        productName: pkg.productName,
        temp: tmpdir(),
        userDirs: await readOptional(join(configHome, "user-dirs.dirs")),
      }),
      pkg,
      relaunch: (relaunchArgs) => {
        Bun.spawn([...host, ...relaunchArgs], {
          // biome-ignore lint/style/noProcessEnv: a relaunch runs as this host did
          env: process.env,
          stdio: ["ignore", "inherit", "inherit"],
        }).unref();
      },
      runSync: (command) => {
        try {
          const ran = runCommandSync(command, { output: true });
          return {
            code: ran.code,
            output: `${ran.stdout.toString()}${ran.stderr}`,
          };
        } catch (error) {
          // A command the desktop lacks, as a shell answers it.
          return {
            code: 127,
            output: error instanceof Error ? error.message : String(error),
          };
        }
      },
    });
    const socket =
      env.DOMICILE_ELECTRON_SOCK ??
      fail(
        "DOMICILE_ELECTRON_SOCK is not set, so there is no desktop to open this app's windows on. Start it from inside a Domicile desktop.",
      );
    const engine = (
      await connectEngineWhenUp(
        () =>
          connectEngine(socket, {
            app_id: pkg.appId,
            electron_version: ELECTRON_VERSION,
            partition: `persist:electron-${pkg.name}`,
            resources_path: mirror,
          }),
        ENGINE_WAIT,
      )
    ).match({ Err: fail, Ok: (value) => value });
    engine.events.on("lost", (why) => fail(`lost the engine: ${why}`));
    engine.events.on("refused", (why) =>
      fail(`the engine refused a request: ${why}`),
    );
    const { ipcMain, ...ipc } = createIpcMain();
    const protocols = createProtocols(engine.send);
    engine.events.on("protocol", (request) => {
      void protocols.answer(request);
    });
    const webRequests = createWebRequests(engine.send, (window) =>
      webContentsOf(window),
    );
    engine.events.on("webRequest", webRequests.hear);
    const userAgentFallback = createUserAgentFallback(engine, () =>
      electronUserAgent(engine.browser, app.getName(), app.getVersion()),
    );
    hooks.userAgentFallback = { ...userAgentFallback };
    const sessionCalls = createSessionCalls(engine.send, userAgentFallback.get);
    engine.events.on("sessionResult", sessionCalls.hear);
    engine.events.on("cookieChanged", sessionCalls.heardCookie);
    const permissions = createPermissions(
      engine.send,
      (window) => webContentsOf(window),
      (warning) => {
        say(Priority.Warning, `electron-host: ${warning}`);
      },
    );
    engine.events.on("permissionRequest", permissions.hear);
    // Each session's storage path, which getStoragePath gives at once. The
    // app's own is known before its main runs.
    const storagePathsLearned: Promise<void>[] = [];
    const session = createSessions(
      protocols,
      webRequests,
      sessionCalls,
      permissions,
      (made) => {
        appEvents.sessionCreated(made);
        storagePathsLearned.push(
          // getStoragePath says so too, when the app asks.
          learnStoragePath(made).catch((error: unknown) => {
            say(
              Priority.Error,
              `electron-host: the engine named no storage path for a session: ${String(error)}`,
            );
          }),
        );
      },
    );
    const downloads = createDownloads(
      engine.send,
      (partition) => session.fromPartition(partition),
      (window) => webContentsOf(window),
    );
    engine.events.on("willDownload", downloads.hearWillDownload);
    engine.events.on("downloadUpdated", downloads.hearUpdate);
    engine.events.on("serviceWorker", session.heardServiceWorker);
    engine.events.on("gpuInfoUpdate", appEvents.gpuInfoUpdated);
    engine.events.on("preconnect", session.heardPreconnect);
    // From ready, as Electron loads the default session's dictionaries then;
    // the engine names those it has loaded as the app connects.
    engine.events.on("dictionaryInitialized", (dictionary) => {
      app
        .whenReady()
        .then(() => session.heardDictionary(dictionary))
        .catch((error: unknown) => {
          say(
            Priority.Error,
            `electron-host: a session's spelling dictionary went unsaid: ${String(error)}`,
          );
        });
    });
    await Promise.all(storagePathsLearned);
    // Read before the app's main runs, as an app reads its theme as it starts.
    const desktop = await reachDesktop(env);
    const theme: { changed?: (next: Appearance) => void } = {};
    const { appearanceChanged, nativeTheme } = createNativeTheme(
      await watchAppearance(desktop.settings, (next) => {
        theme.changed?.(next);
      }),
    );
    theme.changed = appearanceChanged;
    const accent: { changed?: (color: string) => void } = {};
    const { accentColorChanged, systemPreferences } = createSystemPreferences(
      () => false,
      await watchAccentColor(desktop.settings, (color) => {
        accent.changed?.(color);
      }),
    );
    accent.changed = accentColorChanged;
    const moduleHooks = await moduleHooksFound;
    const { click, Menu, MenuItem, model } = createMenu<MenuWindow>({
      appName: app.getName,
      focusedWindow: (): MenuWindow | null => BaseWindow.getFocusedWindow(),
      popup: (window, entries, at, closed) =>
        window.popupMenu(entries, at, closed),
      roles: windowRoles(() => {
        app.quit();
      }),
      // Electron gives every window the app's menu, as each new one starts with.
      setApplicationMenu: (menu) => {
        for (const window of BaseWindow.getAllWindows()) {
          window.setMenu(menu);
        }
      },
    });
    const {
      BaseWindow,
      BrowserView,
      BrowserWindow,
      ImageView,
      View,
      WebContents,
      WebContentsView,
      WebFrameMain,
      webContents,
      webContentsOf,
      webFrameMain,
    } = createBrowserWindow(
      engine,
      app,
      ipc,
      session,
      {
        applicationMenu: Menu.getApplicationMenu,
        click: (menu, command, window) => {
          click(menu, command, undefined, BaseWindow.fromId(window));
        },
        model,
      },
      undefined,
      unsupported,
    );
    const signIns = createSignIns(
      engine.send,
      (window) => webContentsOf(window),
      app,
    );
    engine.events.on("signIn", signIns.hear);
    const messageBoxes = createMessageBoxes(engine.send);
    engine.events.on("window", (event) => {
      if (event.type === "message_box_answered") {
        messageBoxes.hear(event);
      }
    });
    const desktopState = subscribeDesktop();
    hooks.focus = () => {
      for (const window of BaseWindow.getAllWindows()) {
        window.show();
        window.focus();
      }
    };
    hooks.applicationMenu = {
      get: Menu.getApplicationMenu,
      set: (menu) =>
        Menu.setApplicationMenu(
          menu as Parameters<typeof Menu.setApplicationMenu>[0],
        ),
    };
    const WebSocket = createWebSocket(session);
    const electron: Record<string, unknown> = {
      app,
      autoUpdater: createAutoUpdater(),
      BaseWindow,
      BrowserView,
      BrowserWindow,
      ClipboardItem,
      clipboard: createClipboard({ run: runCommandSync }),
      contentTracing: createContentTracing(tmpdir),
      crashReporter: createCrashReporter(),
      desktopCapturer,
      dialog: createDialog({
        askMessageBox: async (window, options) => {
          const over = boxWindow(window, BaseWindow);
          if (over === undefined) {
            // Electron shows it on its own; the engine shows boxes only
            // over a page.
            return unsupported(
              `${app.getName()} shows a message box before any of its windows has a page, which Domicile's engine can't show yet`,
            );
          }
          return await messageBoxes.ask(over, options);
        },
        choose: desktop.choose,
        chooseSync: desktop.chooseSync,
        isDirectory: (path) =>
          statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false,
        printError: (text) => {
          // Electron's error box on a desktop with no dialog for it.
          say(Priority.Error, text);
        },
      }),
      globalShortcut: createGlobalShortcut(warn),
      ImageView,
      ipcMain,
      Menu,
      MenuItem,
      MessageChannelMain,
      MessagePortMain,
      Notification: createNotification(desktop.notifications, {
        appId: pkg.appId,
        name: app.getName(),
      }),
      nativeImage,
      nativeTheme,
      net: createNet(WebSocket),
      netLog: createNetLog(),
      powerMonitor: createPowerMonitor(
        desktopState.statuses,
        idleSeconds,
        connectLoginManager(pkg.productName, () =>
          connectSystemBus(env.DBUS_SYSTEM_BUS_ADDRESS),
        ),
      ),
      powerSaveBlocker: createPowerSaveBlocker(() => {
        const inhibitor = Bun.spawn(
          ["domicile", "inhibit-idle", "--", "sleep", "infinity"],
          { stdio: ["ignore", "ignore", "inherit"] },
        );
        return { stop: () => inhibitor.kill() };
      }),
      protocol: {
        ...session.defaultSession.protocol,
        registerSchemesAsPrivileged: createSchemeRegistration({
          app: pkg.name,
          recordPath: join(
            env.XDG_STATE_HOME ?? join(home, ".local/state"),
            "domicile/electron-schemes.json",
          ),
          refuse: unsupported,
          registered: engine.schemes,
        }),
      },
      safeStorage: createSafeStorage({
        backend: () =>
          selectBackend(
            app.commandLine.getSwitchValue("password-store"),
            env.XDG_CURRENT_DESKTOP,
            (why) => unsupported(`${pkg.productName} ${why}`),
          ),
        password: () => desktop.safeStoragePassword(app.getName()),
      }),
      screen: createScreen(listDisplays, desktopState.displays),
      session,
      shell: createShell(runCommand, {
        ringBell: () => ringBell(waylandSocket(env)),
        trash: createTrash({
          homeTrash: join(
            env.XDG_DATA_HOME ?? join(home, ".local/share"),
            "Trash",
          ),
          now: () => new Date(),
          uid: userInfo().uid,
        }),
      }),
      systemPreferences,
      TouchBar,
      Tray: createTray({
        connect: desktop.connect,
        menus: { click, model },
        name: app.getName,
      }),
      utilityProcess: createUtilityProcess(
        appEvents.childProcessGone,
        moduleHooks,
      ),
      View,
      WebContentsView,
      WebSocket,
      webContents,
      webFrameMain,
    };
    completeElectron(electron, app.getName(), { absent, unsupported, warn });
    // Each class's prototype, or an instance's for a class the host only
    // makes instances of.
    const classes = {
      BaseWindow,
      BrowserView,
      BrowserWindow,
      MessagePortMain,
      Notification: electron.Notification as { prototype: object },
      Tray: electron.Tray as { prototype: object },
      UtilityProcess,
      View,
      WebContents,
      WebContentsView,
      WebFrameMain,
    } satisfies Partial<Record<InstanceType, { prototype: object }>>;
    const instances = {
      Menu: new Menu(),
      MenuItem: new MenuItem({ label: "" }),
      NativeImage: nativeImage.createEmpty(),
      Session: session.defaultSession,
    } satisfies Partial<Record<InstanceType, object>>;
    completeInstances(
      Object.fromEntries([
        ...Object.entries(classes).map(([type, made]) => [
          type,
          made.prototype,
        ]),
        ...Object.entries(instances).map(([type, instance]) => [
          type,
          Object.getPrototypeOf(instance) as object,
        ]),
      ]) as Partial<Record<InstanceType, object>>,
      app.getName(),
      { absent, unsupported, warn },
    );
    // Looking at the app reads its notifications.
    closeOnLook(electron.Notification, (listener) =>
      app.on("browser-window-focus", listener),
    );
    Bun.plugin({
      name: "electron",
      setup: (build) => {
        // `default` for `import electron from "electron"`, which Electron's
        // CommonJS module answers with the whole module.
        const exports = { ...electron, default: electron };
        for (const name of ["electron", "electron/main"]) {
          build.module(name, () => ({ exports, loader: "object" }));
        }
      },
    });
    return {
      afterMain: () => {
        // Before the app's windows, under the name its main gave it.
        userAgentFallback.announce();
        markReady();
      },
      beforeMain: async () => {
        Object.assign(process.versions, {
          chrome: engine.browser.chromeVersion,
          electron: ELECTRON_VERSION,
        });
        process.argv = [process.execPath, ...args];
        // Electron's Chromium has made it before the app's main runs, and
        // apps write there at once: Slack's first local settings did not save.
        await mkdir(app.getPath("userData"), { recursive: true });
      },
      mirror,
      moduleHooks,
      pkg,
    };
  }
};

/** What the app reached for that Electron has and Domicile doesn't do, for its developer. */
export const warn = (why: string) => {
  say(Priority.Warning, `electron-host: ${why}`);
};

/** What the app reached for that not even Electron has on Linux, for its developer. */
const absent = (why: string) => {
  say(Priority.Debug, `electron-host: ${why}`);
};

/** The desktop's displays now, from `domicile list-displays --json`. */
const listDisplays = (): ListedDisplay[] => {
  const ran = runCommandSync(["domicile", "list-displays", "--json"], {
    output: true,
  });
  if (ran.code !== 0) {
    throw new Error(
      `domicile list-displays failed, so the app can't see the screens: ${ran.stderr.trim()}`,
    );
  }
  return JSON.parse(ran.stdout.toString()) as ListedDisplay[];
};

/** What `domicile idle-time --json` prints. */
const idleTimeSchema = z.object({ seconds: z.number().int().nonnegative() });

/** How many whole seconds nobody has used the desktop, from `domicile idle-time --json`. */
const idleSeconds = (): number => {
  const ran = runCommandSync(["domicile", "idle-time", "--json"], {
    output: true,
  });
  if (ran.code !== 0) {
    throw new Error(
      `domicile idle-time failed, so the app can't tell whether anybody is here: ${ran.stderr.trim()}`,
    );
  }
  return idleTimeSchema.parse(JSON.parse(ran.stdout.toString())).seconds;
};

/**
 * `domicile subscribe displays status`, started the first time a module asks
 * for either, and handed to every module that asked.
 */
const subscribeDesktop = () => {
  const displays: ((listed: readonly ListedDisplay[]) => void)[] = [];
  const statuses: ((status: DesktopStatus) => void)[] = [];
  let started = false;
  const start = () => {
    if (started) {
      return;
    }
    started = true;
    let child: ReturnType<typeof subscribeDisplaysAndStatus>;
    try {
      child = subscribeDisplaysAndStatus();
    } catch (error) {
      warn(
        `can't follow the desktop's displays and lock with domicile subscribe: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    child.unref();
    void (async () => {
      let pending = "";
      const decoder = new TextDecoder();
      for await (const chunk of child.stdout) {
        const lines = (pending + decoder.decode(chunk, { stream: true })).split(
          "\n",
        );
        pending = lines.pop() ?? "";
        for (const line of lines.filter((l) => l.trim() !== "")) {
          const message = JSON.parse(line) as {
            type: string;
            displays?: ListedDisplay[];
            status?: DesktopStatus;
          } & DesktopStatus;
          if (
            message.type === "display_list" &&
            message.displays !== undefined
          ) {
            for (const hear of displays) {
              hear(message.displays);
            }
          } else if (message.type === "status") {
            for (const hear of statuses) {
              hear(message.status ?? message);
            }
          }
        }
      }
    })();
  };
  return {
    displays: (hear: (listed: readonly ListedDisplay[]) => void) => {
      displays.push(hear);
      start();
    },
    statuses: (hear: (status: DesktopStatus) => void) => {
      statuses.push(hear);
      start();
    },
  };
};

/** The desktop's services on its session bus, or the host fails, naming why. */
const reachDesktop = async (env: Environment) => {
  const address =
    env.DBUS_SESSION_BUS_ADDRESS ??
    fail(
      "DBUS_SESSION_BUS_ADDRESS is not set, so there is no desktop session bus to read the theme from. Start the app from inside a Domicile desktop.",
    );
  try {
    return await connectDesktop(address);
  } catch (error) {
    return fail(
      `couldn't reach the desktop's settings portal and notification server: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
};

/** Electron's order: an unpacked `app` directory, then `app.asar`. */
const appDirectory = async (mirror: string) => {
  const unpacked = join(mirror, "app");
  return (await readOptional(join(unpacked, "package.json"))) === undefined
    ? join(mirror, "app.asar")
    : unpacked;
};

const readOptional = async (path: string) => {
  try {
    await access(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    } else {
      throw error;
    }
  }
  return readFile(path, "utf8");
};

/**
 * The status the host exits with when the app needs what the engine doesn't
 * do yet: `domicile open --electron` then runs the app on its own Electron.
 * Matches `UNSUPPORTED_EXIT` in `platform/core/launch`.
 */
const UNSUPPORTED_EXIT = 3;

/** Gives up on an app the engine can't run yet, whatever the app catches. */
const unsupported = (why: string): never => {
  say(Priority.Error, `electron-host: ${why}`);
  process.exit(UNSUPPORTED_EXIT);
};

export const fail = (why: string): never => {
  say(Priority.Error, `electron-host: ${why}`);
  process.exit(1);
};
