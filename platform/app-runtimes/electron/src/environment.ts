// The environment variables the host reads, parsed once at its entry point.

/**
 * What the host reads. Each is checked by hand, not with zod: zod is about
 * 11 MiB of every sandboxed utility process's memory, and a utility process
 * needs it for nothing else (`utility-process-child.test.ts`).
 */
export type Environment = {
  /** The session bus, where the desktop serves its portals. */
  readonly DBUS_SESSION_BUS_ADDRESS?: string;
  /** The system bus, where logind is, when it isn't D-Bus's usual one. */
  readonly DBUS_SYSTEM_BUS_ADDRESS?: string;
  /** A utility process's: the app's scripts that import `registerHooks`. */
  readonly DOMICILE_ELECTRON_MODULE_HOOKS?: string;
  /** The engine's Electron socket, which the desktop names to its apps. */
  readonly DOMICILE_ELECTRON_SOCK?: string;
  /** systemd's `<device>:<inode>` of the journal stream stderr may be. */
  readonly JOURNAL_STREAM?: string;
  /** The compositor's socket, where `shell.beep` rings the bell. */
  readonly WAYLAND_DISPLAY?: string;
  readonly XDG_CACHE_HOME?: string;
  readonly XDG_CONFIG_HOME?: string;
  /** The desktop, by which Chromium picks where safeStorage keeps its key. */
  readonly XDG_CURRENT_DESKTOP?: string;
  /** Where the home trash is, for `shell.trashItem`. */
  readonly XDG_DATA_HOME?: string;
  /** Where the compositor's socket is. */
  readonly XDG_RUNTIME_DIR?: string;
  /** Where the apps' own schemes are kept for the desktop's next start. */
  readonly XDG_STATE_HOME?: string;
};

/** Each variable `Environment` names. */
const NAMES = [
  "DBUS_SESSION_BUS_ADDRESS",
  "DBUS_SYSTEM_BUS_ADDRESS",
  "DOMICILE_ELECTRON_MODULE_HOOKS",
  "DOMICILE_ELECTRON_SOCK",
  "JOURNAL_STREAM",
  "WAYLAND_DISPLAY",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_CURRENT_DESKTOP",
  "XDG_DATA_HOME",
  "XDG_RUNTIME_DIR",
  "XDG_STATE_HOME",
] as const satisfies readonly (keyof Environment)[];

/** The variables above from the host's own environment, each by name. */
const processEnvironment = () => {
  const {
    DBUS_SESSION_BUS_ADDRESS,
    DBUS_SYSTEM_BUS_ADDRESS,
    DOMICILE_ELECTRON_MODULE_HOOKS,
    DOMICILE_ELECTRON_SOCK,
    JOURNAL_STREAM,
    WAYLAND_DISPLAY,
    XDG_CACHE_HOME,
    XDG_CONFIG_HOME,
    XDG_CURRENT_DESKTOP,
    XDG_DATA_HOME,
    XDG_RUNTIME_DIR,
    XDG_STATE_HOME,
    // biome-ignore lint/style/noProcessEnv: the one place the host reads its environment
  } = process.env;
  return {
    DBUS_SESSION_BUS_ADDRESS,
    DBUS_SYSTEM_BUS_ADDRESS,
    DOMICILE_ELECTRON_MODULE_HOOKS,
    DOMICILE_ELECTRON_SOCK,
    JOURNAL_STREAM,
    WAYLAND_DISPLAY,
    XDG_CACHE_HOME,
    XDG_CONFIG_HOME,
    XDG_CURRENT_DESKTOP,
    XDG_DATA_HOME,
    XDG_RUNTIME_DIR,
    XDG_STATE_HOME,
  };
};

/** The variables `Environment` names from `source`, each a string; throws for one that isn't. */
export const readEnvironment = (
  source: Readonly<Record<string, unknown>> = processEnvironment(),
): Environment => {
  const environment: Partial<Record<keyof Environment, string>> = {};
  for (const name of NAMES) {
    const value = source[name];
    if (typeof value === "string") {
      environment[name] = value;
    } else if (value !== undefined) {
      throw new TypeError(`electron-host: ${name} is not a string`);
    }
  }
  return environment;
};
