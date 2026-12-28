// A desktop session bus for tests: a private dbus-daemon serving a stand-in
// settings portal with the appearance a test gives, and a notification server
// that writes down each notification, and a tray watcher that writes down
// each item registered with it, and a file chooser portal that answers what a
// test tells it to, and, unless a test says there's none, a Secret Service
// that keeps its items in memory, never locked, and logind's manager, whose
// sleep and shutdown signals a test sends. A test can ask for the system bus's
// policy, where a method call reaches only the bus's own interfaces and
// logind, as on the real system bus logind sits on.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MessageBus } from "dbus-next";
import {
  DBusError,
  interface as dbusInterface,
  Message,
  sessionBus,
  Variant,
} from "dbus-next";

/**
 * The portal's `org.freedesktop.appearance` values. No `accentColor` is the
 * spec's out-of-range accent, which means none.
 */
export type PortalAppearance = {
  colorScheme: number;
  contrast: number;
  accentColor?: [number, number, number];
};

/** A notification the server was sent: its summary, body and hints' values. */
export type SentNotification = {
  appName: string;
  summary: string;
  body: string;
  actions: string[];
  hints: Record<string, unknown>;
};

class Settings extends dbusInterface.Interface {
  readonly #appearance: PortalAppearance;

  constructor(appearance: PortalAppearance) {
    super("org.freedesktop.portal.Settings");
    this.#appearance = appearance;
  }

  ReadOne(namespace: string, key: string) {
    if (namespace === "org.freedesktop.appearance" && key === "color-scheme") {
      return new Variant("u", this.#appearance.colorScheme);
    } else if (
      namespace === "org.freedesktop.appearance" &&
      key === "contrast"
    ) {
      return new Variant("u", this.#appearance.contrast);
    } else if (
      namespace === "org.freedesktop.appearance" &&
      key === "accent-color"
    ) {
      return new Variant("(ddd)", this.#appearance.accentColor ?? [-1, -1, -1]);
    } else {
      throw new DBusError(
        "org.freedesktop.portal.Error.NotFound",
        `no ${namespace} ${key}`,
      );
    }
  }
}

Settings.configureMembers({
  methods: { ReadOne: { inSignature: "ss", outSignature: "v" } },
  signals: { SettingChanged: { signature: "ssv" } },
});

class LoginManager extends dbusInterface.Interface {
  constructor() {
    super("org.freedesktop.login1.Manager");
  }

  PrepareForSleep(start: boolean) {
    return start;
  }

  PrepareForShutdown(start: boolean) {
    return start;
  }
}

LoginManager.configureMembers({
  signals: {
    PrepareForShutdown: { signature: "b" },
    PrepareForSleep: { signature: "b" },
  },
});

class Notifications extends dbusInterface.Interface {
  readonly sent: SentNotification[] = [];

  constructor() {
    super("org.freedesktop.Notifications");
  }

  Notify(
    appName: string,
    _replaces: number,
    _icon: string,
    summary: string,
    body: string,
    actions: string[],
    hints: Record<string, Variant>,
    _timeout: number,
  ) {
    this.sent.push({
      actions,
      appName,
      body,
      hints: Object.fromEntries(
        Object.entries(hints).map(([key, { value }]) => [key, value]),
      ),
      summary,
    });
    return this.sent.length;
  }

  CloseNotification(_id: number) {
    // Nothing to take down: nothing is drawn.
  }

  NotificationClosed(id: number, reason: number) {
    return [id, reason];
  }
}

Notifications.configureMembers({
  methods: {
    CloseNotification: { inSignature: "u", outSignature: "" },
    Notify: { inSignature: "susssasa{sv}i", outSignature: "u" },
  },
  signals: {
    ActionInvoked: { signature: "us" },
    NotificationClosed: { signature: "uu" },
    NotificationReplied: { signature: "us" },
  },
});

/** An item registered with the tray: what it said, and its connection. */
export type RegisteredItem = { service: string; sender: string };

/** A file chooser portal call: its method, title and options' values. */
export type AskedChooser = {
  method: string;
  title: string;
  options: Record<string, unknown>;
};

/** Starts the bus and its services; `address` goes in DBUS_SESSION_BUS_ADDRESS. */
const ITEMS = "/org/freedesktop/secrets/collection/login/";
const PROMPT = "/org/freedesktop/secrets/prompt/1";

/**
 * Whether the fake keyring is locked or not made yet, and whether its prompt
 * is dismissed.
 */
export type KeyringState = {
  locked: boolean;
  missing: boolean;
  dismiss: boolean;
};

/** Answers the Secret Service calls Chromium's key storage makes. */
const serveSecrets = (
  bus: MessageBus,
  secrets: StoredSecret[],
  keyring: KeyringState,
) => {
  const reply = (message: Message, signature: string, body: unknown[]) => {
    bus.send(Message.newMethodReturn(message, signature, body));
    return true;
  };
  const pathOf = (index: number) => `${ITEMS}${index}`;
  bus.addMethodHandler((message: Message) => {
    const body = message.body as unknown[];
    switch (`${message.interface}.${message.member}`) {
      case "org.freedesktop.Secret.Service.OpenSession":
        return reply(message, "vo", [
          new Variant("s", ""),
          "/org/freedesktop/secrets/session/1",
        ]);
      case "org.freedesktop.Secret.Session.Close":
        return reply(message, "", []);
      case "org.freedesktop.Secret.Service.SearchItems": {
        const wanted = body[0] as Record<string, string>;
        const found = secrets.flatMap((item, index) =>
          Object.entries(wanted).every(
            ([key, value]) => item.attributes[key] === value,
          )
            ? [pathOf(index)]
            : [],
        );
        return reply(
          message,
          "aoao",
          keyring.locked ? [[], found] : [found, []],
        );
      }
      case "org.freedesktop.Secret.Service.CreateCollection":
        // As gnome-keyring answers: made once its prompt has a password.
        return reply(message, "oo", ["/", PROMPT]);
      case "org.freedesktop.Secret.Service.Unlock":
        return reply(message, "aoo", [[], PROMPT]);
      case "org.freedesktop.Secret.Prompt.Prompt": {
        reply(message, "", []);
        if (!keyring.dismiss) {
          keyring.locked = false;
          keyring.missing = false;
        }
        bus.send(
          Message.newSignal(
            PROMPT,
            "org.freedesktop.Secret.Prompt",
            "Completed",
            "bv",
            [keyring.dismiss, new Variant("ao", [])],
          ),
        );
        return true;
      }
      case "org.freedesktop.Secret.Service.GetSecrets": {
        const [paths, session] = body as [string[], string];
        return reply(message, "a{o(oayays)}", [
          Object.fromEntries(
            paths.map((path) => [
              path,
              [
                session,
                Buffer.alloc(0),
                Buffer.from(
                  secrets[Number(path.slice(ITEMS.length))]?.secret ?? "",
                ),
                "text/plain",
              ],
            ]),
          ),
        ]);
      }
      case "org.freedesktop.Secret.Service.ReadAlias":
        return reply(message, "o", [
          body[0] === "default" ? ITEMS.slice(0, -1) : "/",
        ]);
      case "org.freedesktop.Secret.Collection.CreateItem": {
        if (keyring.missing) {
          // As GDBus answers for a path with no object at it.
          bus.send(
            Message.newError(
              message as unknown as string,
              "org.freedesktop.DBus.Error.UnknownMethod",
              "Object does not exist at path",
            ),
          );
          return true;
        }
        if (keyring.locked) {
          // As gnome-keyring answers a locked login keyring.
          // dbus-next's typings call the message replied to a string.
          bus.send(
            Message.newError(
              message as unknown as string,
              "org.freedesktop.Secret.Error.IsLocked",
              "Cannot create an item in a locked collection",
            ),
          );
          return true;
        }
        const [properties, [, , value]] = body as [
          Record<string, Variant>,
          [string, Buffer, Buffer, string],
        ];
        secrets.push({
          attributes: properties["org.freedesktop.Secret.Item.Attributes"]
            ?.value as Record<string, string>,
          label: String(properties["org.freedesktop.Secret.Item.Label"]?.value),
          secret: Buffer.from(value).toString("utf8"),
        });
        return reply(message, "oo", [pathOf(secrets.length - 1), "/"]);
      }
      default:
        return false;
    }
  });
};

/** An item in the fake Secret Service. */
export type StoredSecret = {
  label: string;
  attributes: Record<string, string>;
  secret: string;
};

export const startFakeDesktopBus = async (
  appearance: PortalAppearance,
  {
    address: at,
    away = false,
    secretService = true,
    systemPolicy = false,
  }: {
    /** Where to listen, such as at a closed bus's address, as one restarted. */
    address?: string;
    /** Whether settings and notifications aren't there until `arrive`. */
    away?: boolean;
    secretService?: boolean;
    systemPolicy?: boolean;
  } = {},
) => {
  const config = systemPolicy
    ? ["--config-file", await writtenSystemPolicy()]
    : ["--session"];
  const daemon = Bun.spawn(
    [
      "dbus-daemon",
      ...config,
      ...(at === undefined ? [] : [`--address=${at.split(",")[0]}`]),
      "--nofork",
      "--print-address=1",
    ],
    { stderr: "inherit", stdin: "ignore", stdout: "pipe" },
  );
  const reader = daemon.stdout.getReader();
  let printed = "";
  while (!printed.includes("\n")) {
    const { done, value } = await reader.read();
    if (done) {
      throw new Error("test: dbus-daemon exited before printing its address");
    }
    printed += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  const address = printed.trim();
  const bus = sessionBus({ busAddress: address });
  await bus.requestName("org.freedesktop.portal.Desktop", 0);
  await bus.requestName("org.freedesktop.Notifications", 0);
  await bus.requestName("org.kde.StatusNotifierWatcher", 0);
  await bus.requestName("org.freedesktop.login1", 0);
  const registered: RegisteredItem[] = [];
  // By hand rather than as an interface: the item's connection is the
  // message's sender, which an interface's method isn't told.
  bus.addMethodHandler((message: Message) => {
    if (
      message.interface !== "org.kde.StatusNotifierWatcher" ||
      message.member !== "RegisterStatusNotifierItem"
    ) {
      return false;
    }
    registered.push({
      sender: message.sender ?? "",
      service: String(message.body[0]),
    });
    bus.send(Message.newMethodReturn(message));
    return true;
  });
  const secrets: StoredSecret[] = [];
  const keyring: KeyringState = {
    dismiss: false,
    locked: false,
    missing: false,
  };
  if (secretService) {
    await bus.requestName("org.freedesktop.secrets", 0);
    serveSecrets(bus, secrets, keyring);
  }
  const chooser = {
    /** What the portal answers next: a response, and the URIs chosen. */
    answer: { response: 0, uris: [] as string[] },
    asked: [] as AskedChooser[],
  };
  bus.addMethodHandler((message: Message) => {
    if (message.interface !== "org.freedesktop.portal.FileChooser") {
      return false;
    }
    const [, title, options] = message.body as [
      string,
      string,
      Record<string, Variant>,
    ];
    chooser.asked.push({
      method: message.member ?? "",
      options: Object.fromEntries(
        Object.entries(options).map(([key, { value }]) => [key, value]),
      ),
      title,
    });
    const token = String(options.handle_token?.value);
    const sender = (message.sender ?? "").slice(1).replaceAll(".", "_");
    const handle = `/org/freedesktop/portal/desktop/request/${sender}/${token}`;
    bus.send(Message.newMethodReturn(message, "o", [handle]));
    const { response, uris } = chooser.answer;
    bus.send(
      Message.newSignal(
        handle,
        "org.freedesktop.portal.Request",
        "Response",
        "ua{sv}",
        [response, { uris: new Variant("as", uris) }],
      ),
    );
    return true;
  });
  const notifications = new Notifications();
  const arrive = () => {
    bus.export("/org/freedesktop/portal/desktop", new Settings(appearance));
    bus.export("/org/freedesktop/Notifications", notifications);
  };
  if (!away) {
    arrive();
  }
  const logind = new LoginManager();
  bus.export("/org/freedesktop/login1", logind);
  return {
    address,
    /** Puts on the bus what a test started `away`. */
    arrive,
    /** The file chooser portal: what it was asked, and what it answers. */
    chooser,
    close: async () => {
      bus.disconnect();
      daemon.kill();
      await daemon.exited;
    },
    /** Says the user dismissed notification `id`. */
    closeNotification: (id: number) => {
      notifications.NotificationClosed(id, 2);
    },
    /** Whether the keyring is locked or missing, and what its prompt does. */
    keyring,
    /** Resolves once another connection to the bus ends. */
    left: async () => {
      const daemonObject = await bus.getProxyObject(
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
      );
      await new Promise<void>((resolve) => {
        daemonObject
          .getInterface("org.freedesktop.DBus")
          .on(
            "NameOwnerChanged",
            (_name: string, _old: string, now: string) => {
              if (now === "") {
                resolve();
              }
            },
          );
      });
    },
    /** logind's manager, to send its signals. */
    logind,
    /** Each notification the server was sent, in order. */
    notifications: notifications.sent,
    /** Each item registered with the tray, in order. */
    registered,
    /** Takes the tray off the bus and back, as a compositor restart does. */
    restartTray: async () => {
      await bus.releaseName("org.kde.StatusNotifierWatcher");
      await bus.requestName("org.kde.StatusNotifierWatcher", 0);
    },
    /** The Secret Service's items. */
    secrets,
  };
};

/**
 * A bus config with the system bus's default policy: a method call reaches
 * only the bus's own `org.freedesktop.DBus`, `Introspectable` and `Properties`
 * interfaces, as `/usr/share/dbus-1/system.conf` allows, and logind, as its
 * own policy does. Returns its path.
 */
const writtenSystemPolicy = async (): Promise<string> => {
  const path = join(
    await mkdtemp(join(tmpdir(), "domicile-system-bus-")),
    "system.conf",
  );
  await Bun.write(
    path,
    `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:tmpdir=${tmpdir()}</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow user="*"/>
    <allow own="*"/>
    <deny send_type="method_call"/>
    <allow send_type="signal"/>
    <allow send_requested_reply="true" send_type="method_return"/>
    <allow send_requested_reply="true" send_type="error"/>
    <allow receive_type="method_call"/>
    <allow receive_type="method_return"/>
    <allow receive_type="error"/>
    <allow receive_type="signal"/>
    <allow send_destination="org.freedesktop.DBus" send_interface="org.freedesktop.DBus"/>
    <allow send_destination="org.freedesktop.DBus" send_interface="org.freedesktop.DBus.Introspectable"/>
    <allow send_destination="org.freedesktop.DBus" send_interface="org.freedesktop.DBus.Properties"/>
    <allow send_destination="org.freedesktop.login1"/>
  </policy>
</busconfig>
`,
  );
  return path;
};
