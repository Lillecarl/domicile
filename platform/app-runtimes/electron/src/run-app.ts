// The Electron host's whole start but its hand-offs of host power: it reads
// the app, builds its `electron` module, connects it to the desktop and the
// engine, and says what main.ts does around the app's own main. main.ts makes
// the hand-offs (host-hand-offs.ts) between these steps; nothing here gets
// host power, so the security gate reads this file as any other.
// First: before any module makes a schema.
import { apart, throwApart } from "./apart.ts";
import "./zod-without-eval.ts";

import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { access, mkdir, readFile } from "node:fs/promises";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { readAppPackage } from "./app-package.ts";
import { watchAccentColor, watchAppearance } from "./appearance.ts";
import { connectSystemBus } from "./bus.ts";
import {
  askMessageBoxSync,
  connectDesktop,
  runCommand,
  runCommandSync,
  subscribeDisplaysAndStatus,
} from "./desktop.ts";
import { hearDesktopUpdates } from "./desktop-updates.ts";
import { createApp } from "./electron/app.ts";
import { createAutoUpdater } from "./electron/auto-updater.ts";
import { createBrowserWindow } from "./electron/browser-window.ts";
import { ClipboardItem, createClipboard } from "./electron/clipboard.ts";
import type { InstanceType } from "./electron/complete.ts";
import { completeElectron, completeInstances } from "./electron/complete.ts";
import { components } from "./electron/components.ts";
import { createCrashReporter } from "./electron/crash-reporter.ts";
import { desktopCapturer } from "./electron/desktop-capturer.ts";
import { createDialog } from "./electron/dialog.ts";
import { createDownloads } from "./electron/downloads.ts";
import { createGlobalShortcut } from "./electron/global-shortcut.ts";
import { createIpcMain } from "./electron/ipc-main.ts";
import type { MenuEntry } from "./electron/menu.ts";
import { createMenu } from "./electron/menu.ts";
import type { RoleWindow } from "./electron/menu-roles.ts";
import { windowRoles } from "./electron/menu-roles.ts";
import { boxWindow, createMessageBoxes } from "./electron/message-boxes.ts";
import {
  MessageChannelMain,
  MessagePortMain,
} from "./electron/message-port-main.ts";
import { nativeImage } from "./electron/native-image.ts";
import type { Appearance } from "./electron/native-theme.ts";
import { createNativeTheme } from "./electron/native-theme.ts";
import { createNet } from "./electron/net.ts";
import type { Network } from "./electron/network.ts";
import { createNotification, readOnLook } from "./electron/notification.ts";
import { createPermissions } from "./electron/permissions.ts";
import type { DesktopStatus } from "./electron/power.ts";
import {
  createPowerMonitor,
  createPowerSaveBlocker,
} from "./electron/power.ts";
import { createProtocols } from "./electron/protocol.ts";
import { createRendererModules } from "./electron/renderer-modules.ts";
import { createSafeStorage, selectBackend } from "./electron/safe-storage.ts";
import { createSchemeRegistration } from "./electron/schemes.ts";
import type { ListedDisplay } from "./electron/screen.ts";
import { createScreen } from "./electron/screen.ts";
import {
  createSessions,
  learnStoragePath,
  sessionPartition,
} from "./electron/session.ts";
import { createSessionCalls } from "./electron/session-calls.ts";
import { createShell } from "./electron/shell.ts";
import { createSignIns } from "./electron/sign-ins.ts";
import { createSystemPreferences } from "./electron/system-preferences.ts";
import { TouchBar } from "./electron/touch-bar.ts";
import { createContentTracing, createNetLog } from "./electron/tracing.ts";
import { createTrash } from "./electron/trash.ts";
import { createTray } from "./electron/tray.ts";
import {
  createUserAgentFallback,
  electronUserAgent,
} from "./electron/user-agent.ts";
import {
  createUtilityProcess,
  UtilityProcess,
} from "./electron/utility-process.ts";
import { ELECTRON_VERSION } from "./electron/version.ts";
import { createWebRequests } from "./electron/web-request.ts";
import { createWebSocket } from "./electron/web-socket.ts";
import { connectEngine, connectEngineWhenUp } from "./engine.ts";
import type { Environment } from "./environment.ts";
import { readEnvironment } from "./environment.ts";
import { HOST_NODE_ARGS, HOST_NODE_ENV } from "./host-node-args.ts";
import { Priority, say } from "./journal.ts";
import { connectLoginManager } from "./login-manager.ts";
import { mirrorResources, sweepMirrors } from "./mirror.ts";
import { electronPaths } from "./paths.ts";
import { quirksOf } from "./quirks.ts";
import { ringBell, waylandSocket } from "./wayland-bell.ts";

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
  /** The `electron` module the app imports. */
  readonly electron: object;
  /** The app's package, whose `main` runs. */
  readonly pkg: { readonly esm: boolean; readonly main: string };
  /** Readies the process for the app's main: its versions, argv and data directory. */
  readonly beforeMain: () => Promise<void>;
  /** Tells the desktop and the engine the app's main has run. */
  readonly afterMain: () => void;
};

/**
 * Starts the host for `electron-host <resources> [arguments…]` up to the
 * app's main.
 */
export const prepareApp = async (
  [resources, ...args]: string[],
  network: Network,
): Promise<PreparedApp> => {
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
    const { unsupported } = quirksOf(pkg.name);
    if (unsupported !== undefined) {
      fail(`${pkg.productName} ${unsupported}`);
    }
    const configHome = env.XDG_CONFIG_HOME ?? join(home, ".config");
    // How this host was started, so `app.relaunch` can start it again.
    const host = [
      process.execPath,
      ...HOST_NODE_ARGS,
      ...process.argv.slice(1, 3),
    ];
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
        spawn(host[0] as string, [...host.slice(1), ...relaunchArgs], {
          // biome-ignore lint/style/noProcessEnv: a relaunch runs as this host did
          env: { ...process.env, ...HOST_NODE_ENV },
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
    const hello = {
      app_id: pkg.appId,
      electron_version: ELECTRON_VERSION,
      partition: `persist:electron-${pkg.name}`,
      resources_path: mirror,
    };
    const engine = (
      await connectEngineWhenUp(() => connectEngine(socket, hello), ENGINE_WAIT)
    ).match({ Err: fail, Ok: (value) => value });
    engine.events.on("lost", (why) => fail(`lost the engine: ${why}`));
    engine.events.on("refused", (why) =>
      fail(`the engine refused a request: ${why}`),
    );
    const clipboard = createClipboard({ run: runCommandSync });
    const shell = createShell(runCommand, {
      ringBell: () => ringBell(waylandSocket(env)),
      trash: createTrash({
        homeTrash: join(
          env.XDG_DATA_HOME ?? join(home, ".local/share"),
          "Trash",
        ),
        now: () => new Date(),
        uid: userInfo().uid,
      }),
    });
    const { ipcMain, ...ipc } = createIpcMain();
    const protocols = createProtocols(engine.send, network, warn);
    engine.events.on("protocol", (request) => {
      void protocols.answer(request);
    });
    engine.events.on("protocolTaken", protocols.taken);
    engine.events.on("protocolCanceled", protocols.canceled);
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
      (window) => {
        const page = webContentsOf(window);
        return page === undefined ? undefined : sessionPartition(page.session);
      },
    );
    engine.events.on("permissionRequest", permissions.hear);
    engine.events.on("permissionCheck", permissions.heardCheck);
    engine.events.on("window", (event) => {
      if (
        event.type === "navigation_started" &&
        event.main_frame &&
        !event.same_document
      ) {
        // Before the page hears it: a handler's throw is the app's, and
        // must not keep the page from its navigation_started.
        apart(() => {
          permissions.navigating(event.window, event.url);
        }, throwApart);
      }
    });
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
      network,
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
    const { click, Menu, MenuItem, model } = createMenu<MenuWindow>({
      appName: app.getName,
      focusedWindow: (): MenuWindow | null => BaseWindow.getFocusedWindow(),
      popup: (window, entries, at, closed) =>
        window.popupMenu(entries, at, closed),
      roles: windowRoles(
        () => {
          app.quit();
        },
        () => {
          app.showAboutPanel();
        },
      ),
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
      takeWindowNumber,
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
      { ...ipc, modules: createRendererModules({ clipboard, shell }) },
      session,
      {
        applicationMenu: Menu.getApplicationMenu,
        click: (menu, command, window) => {
          click(menu, command, undefined, BaseWindow.fromId(window));
        },
        model,
      },
      undefined,
      fail,
    );
    const signIns = createSignIns(
      engine.send,
      (window) => webContentsOf(window),
      app,
    );
    engine.events.on("signIn", signIns.hear);
    const messageBoxes = createMessageBoxes(engine.send);
    hooks.showAbout = (box) => {
      void messageBoxes.askAlone(takeWindowNumber(), app.getName(), box);
    };
    engine.events.on("window", (event) => {
      if (event.type === "message_box_answered") {
        messageBoxes.hear(event);
      } else if (event.type === "close_asked") {
        messageBoxes.closeAsked(event.window);
      }
    });
    const desktopState = subscribeDesktop();
    hooks.windows = () => BaseWindow.getAllWindows();
    hooks.applicationMenu = {
      get: Menu.getApplicationMenu,
      set: (menu) =>
        Menu.setApplicationMenu(
          menu as Parameters<typeof Menu.setApplicationMenu>[0],
        ),
    };
    const WebSocket = createWebSocket(session, network);
    const electron: Record<string, unknown> = {
      app,
      autoUpdater: createAutoUpdater(),
      BaseWindow,
      BrowserView,
      BrowserWindow,
      ClipboardItem,
      clipboard,
      components,
      contentTracing: createContentTracing(tmpdir),
      crashReporter: createCrashReporter(),
      desktopCapturer,
      dialog: createDialog({
        askMessageBox: async (window, options) => {
          const over = boxWindow(window, BaseWindow);
          return over === undefined
            ? await messageBoxes.askAlone(
                takeWindowNumber(),
                app.getName(),
                options,
              )
            : await messageBoxes.ask(over, options);
        },
        askMessageBoxSync: (options) =>
          askMessageBoxSync({ app: app.getName(), hello, options, socket }),
        choose: desktop.choose,
        chooseSync: desktop.chooseSync,
        isDirectory: (path) =>
          statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false,
        isReady: app.isReady,
        printError: (text) => {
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
      net: createNet(network, WebSocket, session),
      netLog: createNetLog(),
      powerMonitor: createPowerMonitor(
        desktopState.statuses,
        idleSeconds,
        connectLoginManager(pkg.productName, () =>
          connectSystemBus(env.DBUS_SYSTEM_BUS_ADDRESS),
        ),
      ),
      powerSaveBlocker: createPowerSaveBlocker(() => {
        // `cat` holds the screens on until its stdin closes: at `stop`, or
        // as the host exits. A killed `domicile` would leave its command
        // running with the host's stderr, which `domicile open --electron`
        // passes on until every writer closes it.
        const inhibitor = spawn("domicile", ["inhibit-idle", "--", "cat"], {
          stdio: ["pipe", "ignore", "inherit"],
        });
        return { stop: () => inhibitor.stdin.end() };
      }),
      protocol: {
        ...session.defaultSession.protocol,
        registerSchemesAsPrivileged: createSchemeRegistration({
          app: pkg.name,
          recordPath: join(
            env.XDG_STATE_HOME ?? join(home, ".local/state"),
            "domicile/electron-schemes.json",
          ),
          refuse: fail,
          registered: engine.schemes,
        }),
      },
      safeStorage: createSafeStorage({
        backend: () =>
          selectBackend(
            app.commandLine.getSwitchValue("password-store"),
            env.XDG_CURRENT_DESKTOP,
            (why) => fail(`${pkg.productName} ${why}`),
          ),
        password: () => desktop.safeStoragePassword(app.getName()),
      }),
      screen: createScreen(listDisplays, desktopState.displays),
      session,
      shell,
      systemPreferences,
      TouchBar,
      Tray: createTray({
        connect: desktop.connect,
        menus: { click, model },
        name: app.getName,
      }),
      utilityProcess: createUtilityProcess(mirror, appEvents.childProcessGone),
      View,
      WebContentsView,
      WebSocket,
      webContents,
      webFrameMain,
    };
    completeElectron(electron, app.getName(), {
      absent,
      unsupported: fail,
      warn,
    });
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
      { absent, unsupported: fail, warn },
    );
    // Looking at the app reads its notifications.
    readOnLook(
      desktop.readNotifications,
      (listener) => app.on("browser-window-focus", listener),
      warn,
    );
    return {
      afterMain: () => {
        // Before the app's windows, under the name its main gave it.
        userAgentFallback.announce();
        // The first asks the app to quit, as Electron does; another ends it.
        for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) {
          process.once(signal, () => app.quit());
        }
        // In a task of its own, where what a `ready` listener throws is an
        // uncaught exception the app runs on past, not a failed start.
        setImmediate(() => {
          try {
            markReady();
          } finally {
            // After the start, which deleting old mirrors would hold up.
            sweepMirrors(cache).catch((error: unknown) => {
              warn(`couldn't delete old apps' mirrors: ${String(error)}`);
            });
          }
        });
      },
      beforeMain: async () => {
        Object.assign(process.versions, {
          chrome: engine.browser.chromeVersion,
          electron: ELECTRON_VERSION,
        });
        // In place: the app freezes Node's own array, as WebCord does, and
        // can't freeze one the sandbox made.
        process.argv.splice(0, process.argv.length, process.execPath, ...args);
        // Electron's Chromium has made it before the app's main runs, and
        // apps write there at once: Slack's first local settings did not save.
        await mkdir(app.getPath("userData"), { recursive: true });
      },
      // `default` for `import electron from "electron"`, which Electron's
      // CommonJS module answers with the whole module.
      electron: { ...electron, default: electron },
      mirror,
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
    hearDesktopUpdates(child.stdout, { displays, statuses }).catch(
      (error: unknown) => {
        warn(
          `stopped following the desktop's displays and lock: ${String(error)}`,
        );
      },
    );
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

/**
 * Electron's order: an unpacked `app` directory, then `app.asar`. Then
 * `mirror` itself, as a generic Electron is given an app's own directory.
 */
const appDirectory = async (mirror: string) => {
  for (const directory of [
    join(mirror, "app"),
    join(mirror, "app.asar"),
    mirror,
  ]) {
    if ((await readOptional(join(directory, "package.json"))) !== undefined) {
      return directory;
    }
  }
  return join(mirror, "app.asar");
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
 * What starts the line the host gives up with: `domicile open --electron`
 * shows the rest in a notification. Matches `GAVE_UP` in
 * `platform/core/launch`.
 */
const GAVE_UP = "electron-host: gave up: ";

/**
 * Gives up on the app, whatever the app catches. `domicile open --electron`
 * shows `why` in a notification.
 */
export const fail = (why: string): never => {
  say(Priority.Error, `${GAVE_UP}${why}`);
  process.exit(1);
};
