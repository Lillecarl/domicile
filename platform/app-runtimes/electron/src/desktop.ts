// What the host reaches on the desktop itself: commands and the session bus.
// Thin on purpose; what reads their answers is tested on its own.

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, openSync, readFileSync, rmSync } from "node:fs";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import type { MessageBus } from "dbus-next";
import { Message, MessageType, Variant } from "dbus-next";
import type { PortalSettings } from "./appearance.ts";
import { connectBus, keepOnBus } from "./bus.ts";
import type { Ran, RunOptions } from "./electron/clipboard.ts";
import type {
  ChooserAnswer,
  ChooserMethod,
  ChooserOptions,
} from "./electron/dialog.ts";
import type {
  MessageBoxOptions,
  MessageBoxReturnValue,
} from "./electron/message-boxes.ts";
import type { NotificationsBus } from "./electron/notification.ts";
import type { SafeStoragePassword } from "./electron/safe-storage.ts";
import type { Run } from "./electron/shell.ts";
import type { EngineHello } from "./engine.ts";
import { HOST_NODE_ARGS, HOST_NODE_ENV } from "./host-node-args.ts";

/** A program the runtime runs that it has no reason to run. */
const refused = (program: string | undefined) =>
  new Error(
    `the Electron runtime runs only the programs it names, not ${program ?? "an empty command"}`,
  );

/**
 * Runs `command`, answering its exit code and its output, both streams. Only
 * `domicile`, which Electron's `shell` opens things with; any other throws.
 */
export const runCommand: Run = async ([program, ...args]) => {
  if (program !== "domicile") {
    throw refused(program);
  }
  const child = spawn("domicile", [...args], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [[code], out, err] = await Promise.all([
    once(child, "close") as Promise<[number | null]>,
    text(child.stdout),
    text(child.stderr),
  ]);
  return { code: code ?? 1, output: `${out}${err}` };
};

/**
 * `domicile subscribe displays status`: a line on stdout each time the
 * desktop's displays or lock change.
 */
export const subscribeDisplaysAndStatus = () => {
  const child = spawn("domicile", ["subscribe", "displays", "status"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  // Followed while the app runs, never what keeps it running.
  child.unref();
  (child.stdout as Socket).unref();
  return child;
};

/**
 * A logind delay lock on `what` for app `who`: `systemd-inhibit` running
 * `cat` on a pipe from this process, so it ends when the host does.
 */
export const holdDelayLock = (what: string, who: string, why: string) => {
  const child = spawn(
    "systemd-inhibit",
    [`--what=${what}`, "--mode=delay", `--who=${who}`, `--why=${why}`, "cat"],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  // Held while the app runs, never what keeps it running.
  child.unref();
  (child.stdin as Socket).unref();
  return child;
};

/** `org.freedesktop.Notifications` as dbus-next's proxy calls it. */
type NotificationsProxy = {
  readonly Notify: (
    appName: string,
    replaces: number,
    icon: string,
    summary: string,
    body: string,
    actions: readonly string[],
    hints: Record<string, Variant>,
    timeout: number,
  ) => Promise<number>;
  readonly CloseNotification: (id: number) => Promise<void>;
  readonly on: NotificationsBus["on"];
};

/** The desktop's services, as one connection to the session bus reaches them. */
type Services = {
  readonly bus: MessageBus;
  readonly notifications: NotificationsProxy;
  readonly settings: PortalSettings;
};

/**
 * The desktop's services on the session bus at `address`: the settings
 * portal and the notification server, and new connections for tray icons.
 * They are reached again when the bus restarts, and a call waits until then.
 */
export const connectDesktop = async (address: string) => {
  const listens: ((services: Services) => void)[] = [];
  const reached: { now?: Services; next: PromiseWithResolvers<Services> } = {
    next: Promise.withResolvers(),
  };
  const { joined } = keepOnBus(() => connectBus(address), {
    join: async (bus) => {
      const services = await reachServices(bus);
      for (const listen of listens) {
        listen(services);
      }
      reached.now = services;
      reached.next.resolve(services);
    },
    left: () => {
      // Calls already waiting go on waiting for the one `next`.
      if (reached.now !== undefined) {
        delete reached.now;
        reached.next = Promise.withResolvers();
      }
    },
  });
  await joined;
  const services = () => reached.next.promise;
  /** Has `listen` add a listener to the services, and to each reached later. */
  const keepListening = (listen: (services: Services) => void) => {
    listens.push(listen);
    if (reached.now !== undefined) {
      listen(reached.now);
    }
  };
  return {
    choose: async (
      method: ChooserMethod,
      title: string,
      options: ChooserOptions,
    ) => chooseFile((await services()).bus, method, title, options),
    chooseSync: (
      method: ChooserMethod,
      title: string,
      options: ChooserOptions,
    ) => chooseFileSync(address, method, title, options),
    /** A connection of its own, as each tray icon needs. */
    connect: () => connectBus(address),
    notifications: {
      close: async (id) =>
        (await services()).notifications.CloseNotification(id),
      notify: async (call) =>
        (await services()).notifications.Notify(
          call.appName,
          call.replaces,
          call.icon,
          call.summary,
          call.body,
          call.actions,
          Object.fromEntries(
            Object.entries(call.hints).map(([key, [signature, value]]) => [
              key,
              new Variant(signature, value),
            ]),
          ),
          call.timeout,
        ),
      // Each event's own listener, which one signature can't say.
      on: ((
        event: "ActionInvoked",
        listener: (id: number, key: string) => void,
      ) => {
        keepListening(({ notifications }) => {
          notifications.on(event, listener);
        });
      }) as NotificationsBus["on"],
    } satisfies NotificationsBus,
    /**
     * Reads every notification this process sent, by Domicile's own
     * `Seen` beside the spec's interface.
     */
    readNotifications: async () => {
      await (await services()).bus.call(
        new Message({
          destination: "org.freedesktop.Notifications",
          interface: "com.domicile_desktop.Notifications",
          member: "Seen",
          path: "/org/freedesktop/Notifications",
        }),
      );
    },
    /** The app's safe storage password, read when the app first needs it. */
    safeStoragePassword: (application: string) =>
      safeStoragePasswordSync(address, application),
    settings: {
      on: (event, listener) => {
        keepListening(({ settings }) => {
          settings.on(event, listener);
        });
      },
      ReadOne: async (namespace, key) =>
        (await services()).settings.ReadOne(namespace, key),
    } satisfies PortalSettings,
  };
};

const reachServices = async (bus: MessageBus): Promise<Services> => {
  const [portal, server] = await Promise.all([
    bus.getProxyObject(
      "org.freedesktop.portal.Desktop",
      "/org/freedesktop/portal/desktop",
    ),
    bus.getProxyObject(
      "org.freedesktop.Notifications",
      "/org/freedesktop/Notifications",
    ),
  ]);
  // dbus-next types a proxy's members loosely; these are the services' own,
  // typed as the spec says.
  return {
    bus,
    notifications: server.getInterface(
      "org.freedesktop.Notifications",
    ) as unknown as NotificationsProxy,
    settings: portal.getInterface(
      "org.freedesktop.portal.Settings",
    ) as unknown as PortalSettings,
  };
};

/** The connection's own bus name, once the bus has told it. */
const nameOf = async (bus: MessageBus) => {
  const named = bus as MessageBus & { name: string | null };
  if (named.name === null) {
    await new Promise((resolve) => named.once("connect", resolve));
  }
  if (named.name === null) {
    throw new Error("the session bus gave this connection no name");
  }
  return named.name;
};

const busDaemon = (member: string, rule: string) =>
  new Message({
    body: [rule],
    destination: "org.freedesktop.DBus",
    interface: "org.freedesktop.DBus",
    member,
    path: "/org/freedesktop/DBus",
    signature: "s",
  });

let tokens = 0;

/**
 * Asks the desktop's file chooser portal on `bus`, answering once the user
 * has: the response (0 for a choice) and the URIs chosen.
 */
export const chooseFile = async (
  bus: MessageBus,
  method: ChooserMethod,
  title: string,
  options: ChooserOptions,
): Promise<ChooserAnswer> => {
  tokens += 1;
  const token = `electron_host_${process.pid}_${tokens}`;
  const sender = (await nameOf(bus)).slice(1).replaceAll(".", "_");
  const handle = `/org/freedesktop/portal/desktop/request/${sender}/${token}`;
  const rule = `type='signal',interface='org.freedesktop.portal.Request',member='Response',path='${handle}'`;
  // Listening before asking, as the spec says, so a quick answer isn't missed.
  await bus.call(busDaemon("AddMatch", rule));
  let heard: (message: Message) => void = () => undefined;
  const answered = new Promise<[number, Record<string, Variant>]>((resolve) => {
    heard = (message) => {
      if (
        message.type === MessageType.SIGNAL &&
        message.path === handle &&
        message.member === "Response"
      ) {
        resolve(message.body as [number, Record<string, Variant>]);
      }
    };
    bus.on("message", heard);
  });
  try {
    const reply = await bus.call(
      new Message({
        body: [
          "",
          title,
          Object.fromEntries([
            ...Object.entries(options).map(([key, [signature, value]]) => [
              key,
              new Variant(signature, value),
            ]),
            ["handle_token", new Variant("s", token)],
          ]),
        ],
        destination: "org.freedesktop.portal.Desktop",
        interface: "org.freedesktop.portal.FileChooser",
        member: method,
        path: "/org/freedesktop/portal/desktop",
        signature: "ssa{sv}",
      }),
    );
    const [given] = (reply?.body ?? []) as [string?];
    if (given !== handle) {
      throw new Error(
        `the file chooser portal answers at ${String(given)}, not ${handle} as the spec says`,
      );
    }
    const [response, results] = await answered;
    const uris = results.uris?.value as string[] | undefined;
    return { response, uris: uris ?? [] };
  } finally {
    bus.off("message", heard);
    await bus.call(busDaemon("RemoveMatch", rule));
  }
};

/** The command that asks the portal once and prints its answer as JSON. */
export const chooseFileCommand = (
  address: string,
  method: ChooserMethod,
  title: string,
  options: ChooserOptions,
) => [
  process.execPath,
  // The host's own: the sandbox's loader with them.
  ...HOST_NODE_ARGS,
  join(import.meta.dirname, "choose-file.ts"),
  address,
  JSON.stringify({ method, options, title }),
];

/**
 * `chooseFile`, blocking until the user answers, as Electron's `Sync` dialogs
 * do: a child process asks the portal (src/choose-file.ts) while this one
 * waits on it.
 */
export const chooseFileSync = (
  address: string,
  method: ChooserMethod,
  title: string,
  options: ChooserOptions,
): ChooserAnswer => {
  const [program = "", ...args] = chooseFileCommand(
    address,
    method,
    title,
    options,
  );
  const child = spawnSync(program, args, {
    // biome-ignore lint/style/noProcessEnv: the session's own (the sandbox's settings too), run as Node
    env: { ...process.env, ...HOST_NODE_ENV },
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (child.status !== 0) {
    throw new Error(
      `asking the file chooser portal failed: ${child.stderr.toString().trim()}`,
    );
  }
  return JSON.parse(child.stdout.toString()) as ChooserAnswer;
};

/** A message box for ask-message-box.ts to ask. */
export type MessageBoxAsk = {
  /** The app's name, which titles the box's window. */
  readonly app: string;
  readonly hello: EngineHello;
  /** The host's process, whose end takes the box with it. */
  readonly host: number;
  readonly options: MessageBoxOptions;
  /** The engine's socket. */
  readonly socket: string;
};

/** The command that asks the message box on its stdin and prints the answer as JSON. */
export const messageBoxCommand = () => [
  process.execPath,
  // The host's own: the sandbox's loader with them.
  ...HOST_NODE_ARGS,
  join(import.meta.dirname, "ask-message-box.ts"),
];

/** `request` as ask-message-box.ts reads it: on stdin, as a box's text can be long. */
export const messageBoxInput = ({
  app,
  hello,
  host,
  options,
  socket,
}: MessageBoxAsk) =>
  JSON.stringify({
    app,
    hello,
    host,
    // What a box shows: an icon or a signal isn't JSON.
    options: {
      buttons: options.buttons,
      cancelId: options.cancelId,
      checkboxChecked: options.checkboxChecked,
      checkboxLabel: options.checkboxLabel,
      defaultId: options.defaultId,
      detail: options.detail,
      message: String(options.message),
      normalizeAccessKeys: options.normalizeAccessKeys,
      title: options.title,
      type: options.type,
    },
    socket,
  });

/**
 * Asks a message box, blocking until the user answers, as Electron's
 * `showMessageBoxSync` does: a child process asks (src/ask-message-box.ts)
 * while this one waits on it.
 */
export const askMessageBoxSync = (
  request: Omit<MessageBoxAsk, "host">,
): MessageBoxReturnValue => {
  const [program = "", ...args] = messageBoxCommand();
  const child = spawnSync(program, args, {
    // biome-ignore lint/style/noProcessEnv: the session's own (the sandbox's settings too), run as Node
    env: { ...process.env, ...HOST_NODE_ENV },
    input: messageBoxInput({ ...request, host: process.pid }),
  });
  if (child.error !== undefined) {
    throw child.error;
  } else if (child.status !== 0) {
    throw new Error(
      `asking a message box failed: ${child.stderr.toString().trim()}`,
    );
  }
  return JSON.parse(child.stdout.toString()) as MessageBoxReturnValue;
};

/** The command that reads `application`'s safe storage password, printing it as JSON. */
export const safeStoragePasswordCommand = (
  address: string,
  application: string,
) => [
  process.execPath,
  // The host's own: the sandbox's loader with them.
  ...HOST_NODE_ARGS,
  join(import.meta.dirname, "safe-storage-password.ts"),
  address,
  application,
];

/**
 * `application`'s safe storage password, blocking until the Secret Service
 * answers, as Electron's `safeStorage` does: a child process reads it
 * (src/safe-storage-password.ts) while this one waits on it.
 */
export const safeStoragePasswordSync = (
  address: string,
  application: string,
): SafeStoragePassword => {
  const [program = "", ...args] = safeStoragePasswordCommand(
    address,
    application,
  );
  const child = spawnSync(program, args, {
    // biome-ignore lint/style/noProcessEnv: the session's own (the sandbox's settings too), run as Node
    env: { ...process.env, ...HOST_NODE_ENV },
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (child.status !== 0) {
    throw new Error(
      `reading the safe storage password from the Secret Service failed: ${child.stderr.toString().trim()}`,
    );
  }
  const { password } = JSON.parse(child.stdout.toString()) as {
    password: string | null;
  };
  return { password: password ?? undefined };
};

/**
 * How {@link ranSync} wires a command's streams, as `spawnSync`'s options:
 * stdin from `input` or none, stdout piped or not, stderr to a file.
 */
export type SyncStreams = {
  readonly input: Uint8Array | undefined;
  readonly stdio: readonly ["pipe" | "ignore", "pipe" | "ignore", number];
};

/** A finished command, as {@link ranSync} reads it. */
export type Finished = {
  readonly status: number | null;
  readonly stdout?: Buffer | null;
  /** Why it didn't start or was stopped, with Node's code for it. */
  readonly error?: NodeJS.ErrnoException;
};

/**
 * What `start` ran, waiting for it. Its stderr goes through a file, not a
 * pipe: a command that leaves a child running, as `wl-copy` does, would hold
 * a pipe open and this waiting.
 */
export const ranSync = (
  start: (streams: SyncStreams) => Finished,
  { input, output }: RunOptions,
): Ran => {
  const errors = join(
    tmpdir(),
    `electron-host-${process.pid}-${randomUUID()}.stderr`,
  );
  const stderr = openSync(errors, "w", 0o600);
  try {
    const child = start({
      input,
      stdio: [
        input === undefined ? "ignore" : "pipe",
        output ? "pipe" : "ignore",
        stderr,
      ],
    });
    return {
      code: child.status ?? 1,
      stderr: readFileSync(errors, "utf8"),
      stdout: child.stdout ?? Buffer.alloc(0),
      timedOut: child.error?.code === "ETIMEDOUT",
    };
  } finally {
    closeSync(stderr);
    rmSync(errors, { force: true });
  }
};

/**
 * Runs `command` and waits for it, as {@link ranSync}. Only the programs
 * Electron's APIs need, each named here: `domicile` for the displays and idle
 * time, `wl-copy` and `wl-paste` for the clipboard, and `xdg-mime` and
 * `xdg-settings` for the default protocol handler. Any other throws.
 */
export const runCommandSync = (
  [program, ...args]: readonly string[],
  options: RunOptions,
): Ran =>
  // Each start spells its options out, so the reader sees they set no
  // `PATH` that would pick another file for the program's name.
  ranSync((streams) => {
    switch (program) {
      case "domicile":
        return spawnSync("domicile", [...args], {
          input: streams.input,
          stdio: [...streams.stdio],
        });
      case "wl-copy":
        return spawnSync("wl-copy", [...args], {
          input: streams.input,
          stdio: [...streams.stdio],
        });
      case "wl-paste":
        return spawnSync("wl-paste", [...args], {
          input: streams.input,
          // Node's 1 MiB default is less than many images.
          maxBuffer: Number.POSITIVE_INFINITY,
          stdio: [...streams.stdio],
          // The client that owns the copy writes it, and may have hung. The
          // compositor's own reads wait as long.
          timeout: 2000,
        });
      case "xdg-mime":
        return spawnSync("xdg-mime", [...args], {
          input: streams.input,
          stdio: [...streams.stdio],
        });
      case "xdg-settings":
        return spawnSync("xdg-settings", [...args], {
          input: streams.input,
          stdio: [...streams.stdio],
        });
      default:
        throw refused(program);
    }
  }, options);
