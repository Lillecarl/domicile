// The stand-in for Electron's `app`: the app's identity, paths, lifecycle and
// command-line switches.

import { EventEmitter } from "node:events";
import { mkdirSync } from "node:fs";
import { cwd, env as processEnv } from "node:process";
import { apart, throwApart } from "../apart.ts";
import type { AppPackage } from "../app-package.ts";
import type { PathName } from "../paths.ts";
import { pathsUnder } from "../paths.ts";
import type { AboutPanel } from "./about.ts";
import { aboutBox } from "./about.ts";
import { createAccessibilitySupport } from "./accessibility-support.ts";
import type { MessageBoxOptions } from "./message-boxes.ts";
import { nativeImage } from "./native-image.ts";
import { setProxy } from "./proxy.ts";
import type { SecondInstance } from "./single-instance.ts";
import { createSingleInstanceLock } from "./single-instance.ts";
import { uiLocale } from "./ui-locale.ts";

export type AppOptions = {
  /** The app directory: the mirror's extracted `app.asar`. */
  readonly appPath: string;
  readonly exit?: (code: number) => void;
  readonly pkg: AppPackage;
  readonly paths: Readonly<Record<PathName, string>>;
  /** The environment the app's locale comes from. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Runs a command to its end: its exit code and what it printed. */
  readonly runSync?: (command: readonly string[]) => {
    readonly code: number;
    readonly output: string;
  };
  /** Starts the app again once this instance exits, with `args`. */
  readonly relaunch?: (args: readonly string[]) => void;
  /** The command line the app was started with, read when asked. */
  readonly argv?: () => readonly string[];
  /** Rethrows what a listener threw, once the host has gone on. */
  readonly rethrow?: typeof throwApart;
};

/** Hooks the rest of the host gives `app` once they exist. */
export type AppHooks = {
  /** The app's open windows, which `app.quit()` closes first. */
  windows?: () => readonly {
    readonly close: () => void;
    readonly focus: () => void;
    readonly isShowing: () => boolean;
  }[];
  /** Shows the app's about panel. */
  showAbout?: (box: MessageBoxOptions) => void;
  /** `app.applicationMenu`, which `Menu` owns. */
  applicationMenu?: { get: () => unknown; set: (menu: unknown) => void };
  /** `app.userAgentFallback`, which needs the engine's user agent. */
  userAgentFallback?: {
    get: () => string;
    renamed: () => void;
    set: (agent: string) => void;
  };
};

/** The folders Electron makes as an app asks for them: Signal lists the first. */
const MADE_WHEN_ASKED: ReadonlySet<string> = new Set(["crashDumps", "logs"]);

/** What Electron's `child-process-gone` says of a process that went. */
export type ChildProcessGoneDetails = {
  readonly type: "Utility";
  readonly reason: "abnormal-exit" | "crashed" | "killed";
  readonly exitCode: number;
  readonly serviceName: string;
  readonly name: string;
};

/**
 * The `app` an Electron app sees, and what the host calls on it: `markReady`
 * once the engine can open windows, `sessionCreated` with each session it
 * makes, `childProcessGone` when one of the app's processes went, and
 * `gpuInfoUpdated` when the engine learned more of its GPU.
 */
export const createApp = ({
  appPath,
  argv = () => process.argv,
  env = localeEnvironment(),
  exit = (code) => process.exit(code),
  pkg,
  paths,
  relaunch = () => {
    throw new Error("app.relaunch has nothing to start the app again with");
  },
  rethrow = throwApart,
  runSync = () => ({ code: 127, output: "no command runner" }),
}: AppOptions) => {
  const hooks: AppHooks = {};
  const app = new ElectronApp(
    appPath,
    exit,
    pkg,
    paths,
    env,
    runSync,
    relaunch,
    hooks,
    argv,
    rethrow,
  );
  /** Sessions made before ready, which Electron can only make from then. */
  const early: unknown[] = [];
  return {
    app,
    childProcessGone: (details: ChildProcessGoneDetails) => {
      app.emit("child-process-gone", eventObject(), details);
    },
    gpuInfoUpdated: () => {
      // With nothing, as Electron's.
      app.emit("gpu-info-update");
    },
    hooks,
    markReady: () => {
      apart(() => {
        app.emit("will-finish-launching", eventObject());
      }, rethrow);
      for (const session of early.splice(0)) {
        apart(() => {
          app.emit("session-created", session);
        }, rethrow);
      }
      app.markReady();
    },
    sessionCreated: (session: unknown) => {
      if (app.isReady()) {
        app.emit("session-created", session);
      } else {
        early.push(session);
      }
    },
  };
};

/**
 * Electron's `app`. A class because the app listens on it as an
 * `EventEmitter` and reads and sets `name` as a property.
 */
export class ElectronApp extends EventEmitter {
  readonly commandLine: ReturnType<typeof commandLine>;
  readonly isPackaged = true;
  #name: string;
  #version: string;
  #paths: Map<string, string>;
  #ready = Promise.withResolvers<void>();
  #isReady = false;
  /** Whether `quit` waits on the app's windows or its will-quit. */
  #quitting = false;
  #saidQuit = false;
  #badgeCount = 0;
  #relaunchWith: readonly string[] | undefined;
  #aboutPanel: AboutPanel = {};
  #desktopName: string | undefined;
  #lock;
  #appPath: string;
  readonly #accessibility = createAccessibilitySupport(
    () => this.#isReady,
    (enabled) => {
      this.emit("accessibility-support-changed", eventObject(), enabled);
    },
  );

  private readonly exitWith: (code: number) => void;
  private readonly pkg: AppPackage;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly runSync: NonNullable<AppOptions["runSync"]>;
  private readonly relaunchWith: NonNullable<AppOptions["relaunch"]>;
  private readonly hooks: AppHooks;
  private readonly rethrow: typeof throwApart;

  constructor(
    appPath: string,
    exitWith: (code: number) => void,
    pkg: AppPackage,
    paths: Readonly<Record<PathName, string>>,
    env: Readonly<Record<string, string | undefined>>,
    runSync: NonNullable<AppOptions["runSync"]>,
    relaunchWith: NonNullable<AppOptions["relaunch"]>,
    hooks: AppHooks,
    argv: () => readonly string[],
    rethrow: typeof throwApart,
  ) {
    super();
    this.#appPath = appPath;
    this.exitWith = exitWith;
    this.pkg = pkg;
    this.env = env;
    this.runSync = runSync;
    this.relaunchWith = relaunchWith;
    this.hooks = hooks;
    this.rethrow = rethrow;
    this.commandLine = commandLine(argv);
    this.#name = pkg.productName;
    this.#version = pkg.version;
    this.#paths = new Map(Object.entries(paths));
    this.#lock = createSingleInstanceLock(
      () => this.getPath("userData"),
      ({ argv, workingDirectory, additionalData }: SecondInstance) => {
        this.emit(
          "second-instance",
          eventObject(),
          [...argv],
          workingDirectory,
          additionalData,
        );
      },
    );
  }

  get userAgentFallback() {
    return userAgentFallbackOf(this.hooks).get();
  }

  set userAgentFallback(agent: string) {
    userAgentFallbackOf(this.hooks).set(agent);
  }

  get applicationMenu() {
    return this.hooks.applicationMenu?.get() ?? null;
  }

  set applicationMenu(menu: unknown) {
    this.hooks.applicationMenu?.set(menu);
  }

  get accessibilitySupportEnabled() {
    return this.#accessibility.isEnabled();
  }

  set accessibilitySupportEnabled(enabled: boolean) {
    this.#accessibility.setEnabled(enabled);
  }

  get badgeCount() {
    return this.#badgeCount;
  }

  set badgeCount(count: number) {
    this.setBadgeCount(count);
  }

  get name() {
    return this.#name;
  }

  set name(name: string) {
    this.#name = name;
  }

  /** Exits without asking the windows or the app: it hears only `quit`. */
  readonly exit = (code = 0) => {
    if (this.#isReady) {
      this.#sayQuitAndLeave(code);
    } else {
      this.#leave(code);
    }
  };

  /** Every way out: frees the lock, starts again if asked, and exits. */
  readonly #leave = (code: number) => {
    this.#lock.release();
    if (this.#relaunchWith !== undefined) {
      this.relaunchWith(this.#relaunchWith);
    }
    this.exitWith(code);
  };

  // Settings the engine decides, or Chromium's that an app's own Electron
  // would apply and the engine's sandboxed pages already have.
  readonly configureHostResolver = (_options?: unknown) => undefined;
  readonly disableDomainBlockingFor3DAPIs = () => undefined;
  readonly disableHardwareAcceleration = () => undefined;
  readonly enableSandbox = () => undefined;
  readonly isHardwareAccelerationEnabled = () => true;
  readonly isEmojiPanelSupported = () => false;
  readonly setClientCertRequestPasswordHandler = (_handler: unknown) =>
    undefined;

  /** Focuses the app's first window that shows, as Electron does on Linux. */
  readonly focus = (_options?: unknown) => {
    this.hooks
      .windows?.()
      .find((window) => window.isShowing())
      ?.focus();
  };

  /** This process, as Electron lists the app's processes. */
  readonly getAppMetrics = () => {
    const { rss } = process.memoryUsage();
    const kilobytes = Math.round(rss / 1024);
    return [
      {
        cpu: { idleWakeupsPerSecond: 0, percentCPUUsage: 0 },
        creationTime: Date.now() - Math.round(process.uptime() * 1000),
        memory: { peakWorkingSetSize: kilobytes, workingSetSize: kilobytes },
        pid: process.pid,
        sandboxed: false,
        type: "Browser",
      },
    ];
  };

  /** The app the desktop opens `url`'s scheme with, by its desktop file's name. */
  readonly getApplicationNameForProtocol = (url: string) => {
    const scheme = url.split(":")[0] ?? "";
    const { code, output } = this.runSync([
      "xdg-mime",
      "query",
      "default",
      `x-scheme-handler/${scheme}`,
    ]);
    return code === 0 ? output.trim().replace(/\.desktop$/, "") : "";
  };

  readonly getApplicationInfoForProtocol = (url: string) =>
    Promise.resolve().then(() => {
      const name = this.getApplicationNameForProtocol(url);
      if (name === "") {
        throw new Error(`no app opens ${url.split(":")[0]} links`);
      }
      return { icon: nativeImage.createEmpty(), name, path: name };
    });

  /** No file icons on Domicile yet: an empty image, as for a file with none. */
  readonly getFileIcon = async (_path: string, _options?: unknown) =>
    nativeImage.createEmpty();

  /** The engine renders on the GPU; its features as Chromium names them. */
  readonly getGPUFeatureStatus = () => ({
    "2d_canvas": "enabled",
    canvas_oop_rasterization: "enabled_on",
    gpu_compositing: "enabled",
    multiple_raster_threads: "enabled_on",
    opengl: "enabled_on",
    rasterization: "enabled",
    raw_draw: "disabled_off",
    skia_graphite: "disabled_off",
    video_decode: "enabled",
    video_encode: "enabled",
    vulkan: "disabled_off",
    webgl: "enabled",
    webgl2: "enabled",
    webgpu: "enabled",
  });

  readonly getGPUInfo = async (_infoType: string) => ({
    auxAttributes: {},
    gpuDevice: [],
    machineModelName: "",
    machineModelVersion: "",
  });

  /** The language of Chromium's own text: `de` from `LANG=de_DE.UTF-8`. */
  readonly getLocale = () => uiLocale(localeOf(this.env));

  readonly getLocaleCountryCode = () => localeOf(this.env).split("-")[1] ?? "";

  readonly getSystemLocale = () => localeOf(this.env);

  readonly getPreferredSystemLanguages = () => {
    const languages = (this.env.LANGUAGE ?? "")
      .split(":")
      .filter((language) => language !== "")
      .map(asBcp47);
    return languages.length > 0 ? languages : [localeOf(this.env)];
  };

  readonly hasSingleInstanceLock = () => this.#lock.has();

  readonly requestSingleInstanceLock = (additionalData: unknown = {}) =>
    this.#lock.request({
      additionalData,
      argv: process.argv,
      workingDirectory: cwd(),
    });

  readonly releaseSingleInstanceLock = () => {
    this.#lock.release();
  };

  /** No client certificates on Domicile yet: Chromium's "failed" result. */
  readonly importCertificate = (
    _options: unknown,
    callback: (result: number) => void,
  ) => {
    callback(-2);
  };

  /** Whether the desktop opens `protocol` links with this app, as `xdg-settings` says. */
  readonly isDefaultProtocolClient = (protocol: string) => {
    const desktop = this.#desktopFile();
    const { code, output } = this.runSync([
      "xdg-settings",
      "check",
      "default-url-scheme-handler",
      protocol,
      desktop,
    ]);
    return code === 0 && output.trim() === "yes";
  };

  /** Makes this app the one `protocol` links open, with `xdg-settings`, as Electron does. */
  readonly setAsDefaultProtocolClient = (protocol: string) => {
    const desktop = this.#desktopFile();
    return (
      this.runSync([
        "xdg-settings",
        "set",
        "default-url-scheme-handler",
        protocol,
        desktop,
      ]).code === 0
    );
  };

  /** The app's desktop file, as `xdg-settings` names it. */
  readonly #desktopFile = () =>
    this.#desktopName ?? `${this.pkg.appId}.desktop`;

  readonly relaunch = (options: { args?: readonly string[] } = {}) => {
    this.#relaunchWith = options.args ?? process.argv.slice(1);
  };

  /** Every connection goes direct: the engine doesn't take a proxy from the app. */
  readonly resolveProxy = async (_url: string) => "DIRECT";

  readonly setProxy = setProxy;

  readonly setAboutPanelOptions = (options: AboutPanel) => {
    this.#aboutPanel = { ...options };
  };

  readonly showAboutPanel = () => {
    if (this.hooks.showAbout === undefined) {
      throw new Error(
        "the app's main hasn't started, so nothing shows its about panel",
      );
    } else {
      this.hooks.showAbout(
        aboutBox(
          { name: this.#name, version: this.#version },
          this.#aboutPanel,
        ),
      );
    }
  };

  readonly setAppLogsPath = (path?: string) => {
    this.#paths.set("logs", path ?? `${this.getPath("userData")}/logs`);
  };

  /** The count Electron keeps on Linux, where only Unity's launcher shows it. */
  readonly setBadgeCount = (count = 0) => {
    this.#badgeCount = count;
    return true;
  };

  readonly getBadgeCount = () => this.#badgeCount;

  // Electron's typings mark these as macOS's and Windows', and its Linux build
  // has them too: this is what it answers there.
  readonly getAccessibilitySupportFeatures = this.#accessibility.features;
  readonly isAccessibilitySupportEnabled = this.#accessibility.isEnabled;
  readonly setAccessibilitySupportEnabled = this.#accessibility.setEnabled;
  readonly setAccessibilitySupportFeatures = this.#accessibility.setFeatures;
  readonly getLoginItemSettings = (_options?: unknown) => ({
    executableWillLaunchAtLogin: false,
    openAtLogin: false,
    wasOpenedAtLogin: false,
  });
  readonly setLoginItemSettings = (_settings: unknown) => undefined;
  readonly addRecentDocument = (_path: string) => undefined;
  readonly clearRecentDocuments = () => undefined;
  readonly getRecentDocuments = () => [] as string[];
  readonly removeAsDefaultProtocolClient = (_protocol: string) => false;
  readonly setAppUserModelId = (_id: string) => undefined;

  /** Whether Unity's launcher shows the badge: no Domicile shell is Unity. */
  readonly isUnityRunning = () => false;

  readonly setDesktopName = (name: string) => {
    this.#desktopName = name;
  };

  readonly getAppPath = () => this.#appPath;

  /** Electron's own, which its typings leave out. */
  readonly setAppPath = (path: string) => {
    this.#appPath = path;
  };

  readonly getName = () => this.#name;

  readonly getPath = (name: string): string => {
    const path =
      this.#paths.get(name) ??
      (name === "userData"
        ? undefined
        : pathsUnder(this.getPath("userData")).get(name));
    if (path === undefined) {
      throw new Error(`Failed to get '${name}' path`);
    } else {
      if (MADE_WHEN_ASKED.has(name)) {
        mkdirSync(path, { recursive: true });
      }
      return path;
    }
  };

  readonly getVersion = () => this.#version;

  readonly isReady = () => this.#isReady;

  readonly markReady = () => {
    this.#isReady = true;
    this.#ready.resolve();
    this.emit("ready", eventObject(), {});
  };

  /**
   * Closes the app's windows, then exits, as Electron does. A prevented
   * before-quit, window close or will-quit keeps the app up.
   */
  readonly quit = () => {
    if (!this.#quitting) {
      const beforeQuit = eventObject();
      this.emit("before-quit", beforeQuit);
      if (!beforeQuit.defaultPrevented) {
        this.#quitting = true;
        const windows = this.hooks.windows?.() ?? [];
        if (windows.length === 0) {
          this.#finishQuitting();
        } else {
          for (const window of windows) {
            apart(() => {
              window.close();
            }, this.rethrow);
          }
        }
      }
    }
  };

  /** A window stayed open, which ends a quit under way. */
  readonly quitCanceled = () => {
    this.#quitting = false;
  };

  /**
   * The app's last window closed: a quit under way goes on. Otherwise the app
   * quits, unless it listens for window-all-closed.
   */
  readonly allWindowsClosed = () => {
    if (this.#quitting) {
      this.#finishQuitting();
    } else if (this.listenerCount("window-all-closed") > 0) {
      this.emit("window-all-closed");
    } else {
      this.quit();
    }
  };

  readonly #finishQuitting = () => {
    const willQuit = eventObject();
    try {
      this.emit("will-quit", willQuit);
    } catch (error) {
      this.#quitting = false;
      throw error;
    }
    if (willQuit.defaultPrevented) {
      this.#quitting = false;
    } else {
      this.#sayQuitAndLeave(0);
    }
  };

  readonly #sayQuitAndLeave = (code: number) => {
    // A quit listener can call exit, and hears of the quit only once.
    if (!this.#saidQuit) {
      this.#saidQuit = true;
      try {
        this.emit("quit", eventObject(), code);
      } catch (error) {
        // The app goes all the same, as in Electron, but once its
        // uncaughtException has heard of this.
        setImmediate(() => this.#leave(code));
        throw error;
      }
    }
    this.#leave(code);
  };

  readonly setName = (name: string) => {
    this.#name = name;
    // Before the engine, it reads the name when it reaches it.
    this.hooks.userAgentFallback?.renamed();
  };

  /** Electron has it, undocumented: Headlamp names its own version. */
  readonly setVersion = (version: string) => {
    this.#version = version;
    this.hooks.userAgentFallback?.renamed();
  };

  readonly setPath = (name: string, path: string) => {
    this.#paths.set(name, path);
  };

  readonly whenReady = () => this.#ready.promise;
}

/** The variables an app's locale comes from, read by name. */
const localeEnvironment = () => {
  const { LANG, LANGUAGE, LC_ALL, LC_MESSAGES } = processEnv;
  return { LANG, LANGUAGE, LC_ALL, LC_MESSAGES };
};

/** The system's locale from the environment: `en_US.UTF-8` is `en-US`. */
const localeOf = (env: Readonly<Record<string, string | undefined>>) => {
  const locale = asBcp47(env.LC_ALL || env.LC_MESSAGES || env.LANG || "en_US");
  return locale === "C" || locale === "POSIX" ? "en-US" : locale;
};

const asBcp47 = (locale: string) =>
  (locale.split(".")[0] ?? locale).split("@")[0]?.replace("_", "-") ?? locale;

/**
 * The switches the app was started with (`--name` or `--name=value`, up to
 * a bare `--`), which Chromium's command line holds from the start: an app
 * reads `--password-store` or its own flags through `app.commandLine`.
 */
const startedWith = (argv: readonly string[]) => {
  const switches = new Map<string, string>();
  for (const arg of argv.slice(1)) {
    if (arg === "--") {
      break;
    }
    const matched = /^--([^=]+)(?:=(.*))?$/su.exec(arg);
    if (matched?.[1] !== undefined) {
      switches.set(matched[1], matched[2] ?? "");
    }
  }
  return switches;
};

/** `app.commandLine`: switches the app appends for Chromium, and its own. */
const commandLine = (argv: () => readonly string[]) => {
  const switches = new Map<string, string>();
  const args: string[] = [];
  return {
    appendArgument: (value: string) => {
      args.push(value);
    },
    appendSwitch: (name: string, value = "") => {
      switches.set(name, value);
    },
    getSwitchValue: (name: string) =>
      switches.get(name) ?? startedWith(argv()).get(name) ?? "",
    hasSwitch: (name: string) =>
      switches.has(name) || startedWith(argv()).has(name),
    removeSwitch: (name: string) => {
      switches.delete(name);
    },
  };
};

/** The event object Electron passes first to an `app` listener. */
const eventObject = () => {
  const event = {
    defaultPrevented: false,
    preventDefault: () => {
      event.defaultPrevented = true;
    },
  };
  return event;
};

/** The host's `app.userAgentFallback`, which it sets once it reaches the engine. */
const userAgentFallbackOf = (hooks: AppHooks) => {
  if (hooks.userAgentFallback === undefined) {
    throw new Error(
      "app.userAgentFallback was used before the host reached the engine",
    );
  } else {
    return hooks.userAgentFallback;
  }
};
