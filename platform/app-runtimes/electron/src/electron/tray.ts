// The stand-in for Electron's `Tray`: a StatusNotifierItem on the session bus,
// with its context menu served as a `com.canonical.dbusmenu`, as Electron
// does on Linux. Domicile's tray reads both (docs/architecture/SYSTEM-TRAY.md).
//
// Each tray has its own bus connection, so `destroy` takes its icon down: the
// tray forgets an item when the connection that registered it goes. It joins
// the bus again when the bus restarts.

import { EventEmitter } from "node:events";

import type { MessageBus } from "dbus-next";
import {
  interface as dbusInterface,
  Message,
  MessageType,
  Variant,
} from "dbus-next";

import { keepOnBus } from "../bus.ts";
import type { MenuEntry } from "./menu.ts";
import type { NativeImage } from "./native-image.ts";
import { nativeImage } from "./native-image.ts";

const ITEM_PATH = "/StatusNotifierItem";
const MENU_PATH = "/MenuBar";
const WATCHER = "org.kde.StatusNotifierWatcher";

/** What the tray needs of the menus: their model, and a click on an entry. */
export type TrayMenus<Menu> = {
  readonly model: (menu: Menu) => MenuEntry[];
  readonly click: (menu: Menu, command: number) => void;
};

export type TrayDependencies<Menu> = {
  /** A new connection to the session bus, one per tray. */
  readonly connect: () => MessageBus;
  /** The app's name: the item's id and title. */
  readonly name: () => string;
  readonly menus: TrayMenus<Menu>;
};

/** An `IconPixmap`: width, height and big-endian ARGB. */
type Pixmap = [number, number, Buffer];

/**
 * `image` as `IconPixmap`'s one picture, or none for an empty image. As in
 * Electron, it is the one for the largest scale factor. A BGRA pixel's bytes
 * reversed are big-endian ARGB, so `swap32` converts it natively.
 */
export const pixmapsOf = (image: NativeImage): Pixmap[] => {
  if (image.isEmpty()) {
    return [];
  }
  const scaleFactor = Math.max(...image.getScaleFactors());
  const { height, width } = image.getSize(scaleFactor);
  return [[width, height, image.toBitmap({ scaleFactor }).swap32()]];
};

/**
 * An Electron label as dbusmenu writes it: Electron's `&` marks a mnemonic and
 * `&&` is an ampersand; dbusmenu's mnemonic mark is `_`, and `__` an
 * underscore.
 */
export const dbusmenuLabel = (label: string) =>
  label.replaceAll(/&&|&|_/g, (mark) => {
    if (mark === "&&") {
      return "&";
    } else if (mark === "&") {
      return "_";
    } else {
      return "__";
    }
  });

/** An entry's dbusmenu properties. */
export const propertiesOf = (entry: MenuEntry): Record<string, Variant> => {
  const properties: Record<string, Variant> = {
    enabled: new Variant("b", entry.enabled),
    visible: new Variant("b", entry.visible),
  };
  if (entry.type === "separator") {
    properties.type = new Variant("s", "separator");
    return properties;
  }
  properties.label = new Variant("s", dbusmenuLabel(entry.label));
  if (entry.type === "checkbox" || entry.type === "radio") {
    properties["toggle-type"] = new Variant(
      "s",
      entry.type === "checkbox" ? "checkmark" : "radio",
    );
    properties["toggle-state"] = new Variant("i", entry.checked ? 1 : 0);
  }
  if (entry.submenu !== undefined) {
    properties["children-display"] = new Variant("s", "submenu");
  }
  if (entry.icon !== undefined) {
    const [, base64 = ""] = entry.icon.split(",", 2);
    properties["icon-data"] = new Variant("ay", Buffer.from(base64, "base64"));
  }
  return properties;
};

/** A dbusmenu layout item, `(ia{sv}av)`. */
type Layout = [number, Record<string, Variant>, Variant[]];

/** The layout under `id`, to `depth` levels (-1 for all), as `GetLayout` answers. */
export const layoutOf = (
  entries: readonly MenuEntry[],
  id: number,
  depth: number,
): Layout => {
  const root: MenuEntry = {
    checked: false,
    enabled: true,
    id: 0,
    label: "",
    sublabel: "",
    submenu: entries,
    toolTip: "",
    type: "submenu",
    visible: true,
  };
  const found = id === 0 ? root : findEntry(entries, id);
  if (found === undefined) {
    throw new Error(`this menu has no entry ${id}`);
  }
  const build = (entry: MenuEntry, left: number): Layout => [
    entry.id,
    entry.id === 0
      ? { "children-display": new Variant("s", "submenu") }
      : propertiesOf(entry),
    left === 0
      ? []
      : (entry.submenu ?? []).map(
          (child) => new Variant("(ia{sv}av)", build(child, left - 1)),
        ),
  ];
  return build(found, depth);
};

const findEntry = (
  entries: readonly MenuEntry[],
  id: number,
): MenuEntry | undefined => {
  for (const entry of entries) {
    if (entry.id === id) {
      return entry;
    }
    const inside = findEntry(entry.submenu ?? [], id);
    if (inside !== undefined) {
      return inside;
    }
  }
  return undefined;
};

/**
 * The parts of a tray its D-Bus objects read. `pixmaps` converts the icon on
 * its first read only: under the host's sandbox, converting an app's icon
 * takes most of a second, which would hold up every click.
 */
type TrayState = {
  readonly name: string;
  readonly toolTip: string;
  readonly pixmaps: () => Pixmap[];
  readonly hasMenu: boolean;
  readonly clicked: (kind: "click" | "middle-click" | "right-click") => void;
};

/** `org.kde.StatusNotifierItem`. */
class Item extends dbusInterface.Interface {
  private readonly state: () => TrayState;

  constructor(state: () => TrayState) {
    super("org.kde.StatusNotifierItem");
    this.state = state;
  }

  get Category() {
    return "ApplicationStatus";
  }
  get Id() {
    return this.state().name;
  }
  get Title() {
    return this.state().name;
  }
  get Status() {
    return "Active";
  }
  get WindowId() {
    return 0;
  }
  get IconThemePath() {
    return "";
  }
  get IconName() {
    return "";
  }
  get IconPixmap() {
    return this.state().pixmaps();
  }
  get OverlayIconName() {
    return "";
  }
  get OverlayIconPixmap() {
    return [];
  }
  get AttentionIconName() {
    return "";
  }
  get AttentionIconPixmap() {
    return [];
  }
  get AttentionMovieName() {
    return "";
  }
  get ToolTip() {
    return ["", [], this.state().toolTip, ""];
  }
  get ItemIsMenu() {
    return false;
  }
  get Menu() {
    return this.state().hasMenu ? MENU_PATH : "/NO_DBUSMENU";
  }

  Activate(_x: number, _y: number) {
    this.state().clicked("click");
  }
  SecondaryActivate(_x: number, _y: number) {
    this.state().clicked("middle-click");
  }
  ContextMenu(_x: number, _y: number) {
    this.state().clicked("right-click");
  }
  Scroll(_delta: number, _orientation: string) {
    // Electron's Linux tray has no scroll event.
  }
  /**
   * The token a click hands over. The engine raises the app's windows itself,
   * as Domicile's own pages, so it needs none.
   */
  ProvideXdgActivationToken(_token: string) {
    // See above.
  }

  NewTitle() {
    return undefined;
  }
  NewIcon() {
    return undefined;
  }
  NewToolTip() {
    return undefined;
  }
  NewStatus(status: string) {
    return status;
  }
}

Item.configureMembers({
  methods: {
    Activate: { inSignature: "ii" },
    ContextMenu: { inSignature: "ii" },
    ProvideXdgActivationToken: { inSignature: "s" },
    Scroll: { inSignature: "is" },
    SecondaryActivate: { inSignature: "ii" },
  },
  properties: {
    AttentionIconName: { access: "read", signature: "s" },
    AttentionIconPixmap: { access: "read", signature: "a(iiay)" },
    AttentionMovieName: { access: "read", signature: "s" },
    Category: { access: "read", signature: "s" },
    IconName: { access: "read", signature: "s" },
    IconPixmap: { access: "read", signature: "a(iiay)" },
    IconThemePath: { access: "read", signature: "s" },
    Id: { access: "read", signature: "s" },
    ItemIsMenu: { access: "read", signature: "b" },
    Menu: { access: "read", signature: "o" },
    OverlayIconName: { access: "read", signature: "s" },
    OverlayIconPixmap: { access: "read", signature: "a(iiay)" },
    Status: { access: "read", signature: "s" },
    Title: { access: "read", signature: "s" },
    ToolTip: { access: "read", signature: "(sa(iiay)ss)" },
    WindowId: { access: "read", signature: "i" },
  },
  signals: {
    NewIcon: { signature: "" },
    NewStatus: { signature: "s" },
    NewTitle: { signature: "" },
    NewToolTip: { signature: "" },
  },
});

/** `com.canonical.dbusmenu`, serving the tray's context menu. */
class DbusMenu extends dbusInterface.Interface {
  revision = 1;

  private readonly entries: () => readonly MenuEntry[];
  private readonly clicked: (id: number) => void;

  constructor(
    entries: () => readonly MenuEntry[],
    clicked: (id: number) => void,
  ) {
    super("com.canonical.dbusmenu");
    this.entries = entries;
    this.clicked = clicked;
  }

  get Version() {
    return 3;
  }
  get TextDirection() {
    return "ltr";
  }
  get Status() {
    return "normal";
  }
  get IconThemePath() {
    return [];
  }

  GetLayout(parent: number, depth: number, _names: string[]) {
    return [this.revision, layoutOf(this.entries(), parent, depth)];
  }

  GetGroupProperties(ids: number[], _names: string[]) {
    const entries = this.entries();
    const wanted = ids.length === 0 ? allIds(entries) : ids;
    return wanted.flatMap((id) => {
      const entry = findEntry(entries, id);
      return entry === undefined ? [] : [[id, propertiesOf(entry)]];
    });
  }

  GetProperty(id: number, name: string) {
    const entry = findEntry(this.entries(), id);
    const value = entry && propertiesOf(entry)[name];
    if (value === undefined) {
      throw new Error(`this menu's entry ${id} has no ${name}`);
    }
    return value;
  }

  Event(id: number, event: string, _data: Variant, _timestamp: number) {
    if (event === "clicked") {
      this.clicked(id);
    }
  }

  EventGroup(events: [number, string, Variant, number][]) {
    for (const [id, event, data, timestamp] of events) {
      this.Event(id, event, data, timestamp);
    }
    return [];
  }

  /** Nothing changes as the menu opens: the app sets it ahead of time. */
  AboutToShow(_id: number) {
    return false;
  }

  AboutToShowGroup(_ids: number[]) {
    return [[], []];
  }

  LayoutUpdated(revision: number, parent: number) {
    return [revision, parent];
  }
}

const allIds = (entries: readonly MenuEntry[]): number[] =>
  entries.flatMap((entry) => [entry.id, ...allIds(entry.submenu ?? [])]);

DbusMenu.configureMembers({
  methods: {
    AboutToShow: { inSignature: "i", outSignature: "b" },
    AboutToShowGroup: { inSignature: "ai", outSignature: "aiai" },
    Event: { inSignature: "isvu" },
    EventGroup: { inSignature: "a(isvu)", outSignature: "ai" },
    GetGroupProperties: { inSignature: "aias", outSignature: "a(ia{sv})" },
    GetLayout: { inSignature: "iias", outSignature: "u(ia{sv}av)" },
    GetProperty: { inSignature: "is", outSignature: "v" },
  },
  properties: {
    IconThemePath: { access: "read", signature: "as" },
    Status: { access: "read", signature: "s" },
    TextDirection: { access: "read", signature: "s" },
    Version: { access: "read", signature: "u" },
  },
  signals: {
    LayoutUpdated: { signature: "ui" },
  },
});

type Rectangle = { x: number; y: number; width: number; height: number };

/** The keys held for a click: none, as a tray click doesn't say. */
const NO_KEYS = {
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  preventDefault: () => undefined,
  shiftKey: false,
};

const NO_BOUNDS: Rectangle = { height: 0, width: 0, x: 0, y: 0 };

/** A menu as the tray watches it: it says when it changes, and has submenus. */
type WatchedMenu = EventEmitter & {
  readonly items: readonly { readonly submenu: WatchedMenu | undefined }[];
};

/** Builds Electron's `Tray` for one app; `Menu` is its `Menu` class. */
export const createTray = <Menu extends WatchedMenu>(
  dependencies: TrayDependencies<Menu>,
) => {
  class Tray extends EventEmitter {
    /** Takes it off the bus. `undefined` once destroyed. */
    #leave: (() => void) | undefined;
    #image: NativeImage;
    /** `#image` as the tray reads it, once it has. */
    #pixmaps: Pixmap[] | undefined;
    #toolTip = "";
    readonly #guid: string | null;
    #menu: Menu | null = null;
    /** The menus a change in shows up from: the context menu and its submenus. */
    #watched = new Set<WatchedMenu>();
    /**
     * Its objects on the bus, while it is on one. Each connection has its own:
     * a signal goes to every bus its object was ever put on, ended or not.
     */
    #objects: { readonly item: Item; readonly menu: DbusMenu } | undefined;
    readonly #menuChanged = () => {
      this.#watch();
      const menu = this.#alive()?.menu;
      if (menu !== undefined) {
        menu.revision += 1;
        menu.LayoutUpdated(menu.revision, 0);
      }
    };

    constructor(image: NativeImage | string, guid?: string) {
      super();
      this.#guid = guid ?? null;
      this.#image = imageOf(image);
      const { joined, stop } = keepOnBus(dependencies.connect, {
        join: (bus) => {
          const item = this.#newItem();
          const menu = this.#newMenu();
          bus.export(ITEM_PATH, item);
          bus.export(MENU_PATH, menu);
          this.#objects = { item, menu };
          return keepRegistered(bus);
        },
        left: () => {
          this.#objects = undefined;
        },
      });
      this.#leave = stop;
      // A desktop with no tray is Domicile's bug, not the app's: let it show.
      void joined;
    }

    readonly setImage = (image: NativeImage | string) => {
      this.#image = imageOf(image);
      this.#pixmaps = undefined;
      this.#alive()?.item.NewIcon();
    };

    /** The image while pressed, on macOS. */
    readonly setPressedImage = (_image: NativeImage | string) => undefined;

    readonly setToolTip = (toolTip: string) => {
      this.#toolTip = toolTip;
      this.#alive()?.item.NewToolTip();
    };

    /** Shown beside the icon on macOS; Electron drops it on Linux. */
    readonly setTitle = (_title: string, _options?: object) => undefined;
    readonly getTitle = () => "";

    readonly getGUID = () => this.#guid;

    readonly setContextMenu = (menu: Menu | null) => {
      const had = this.#menu !== null;
      this.#menu = menu;
      if (had !== (menu !== null)) {
        // The item's Menu property changed: the tray reads it again.
        this.#alive()?.item.NewStatus("Active");
      }
      this.#menuChanged();
    };

    /** Electron's double-click setting is macOS's and Windows'. */
    readonly setIgnoreDoubleClickEvents = (_ignore: boolean) => undefined;
    readonly getIgnoreDoubleClickEvents = () => false;

    /** Balloons are Windows'. */
    readonly displayBalloon = (_options: object) => undefined;
    readonly removeBalloon = () => undefined;
    readonly focus = () => undefined;

    /** Opening the menu is the shell's, on a click on the icon. */
    readonly popUpContextMenu = (_menu?: Menu, _position?: object) => undefined;
    readonly closeContextMenu = () => undefined;

    /** Where the icon is: the shell's, and not told. */
    readonly getBounds = () => ({ ...NO_BOUNDS });

    readonly isDestroyed = () => this.#leave === undefined;

    readonly destroy = () => {
      this.#leave?.();
      this.#leave = undefined;
      this.#menu = null;
      this.#watch();
    };

    /** Its objects, while the tray is up and on the bus. */
    #alive() {
      return this.#leave === undefined ? undefined : this.#objects;
    }

    #newItem() {
      return new Item(() => ({
        clicked: (kind) => {
          this.emit(kind, NO_KEYS, NO_BOUNDS, { x: 0, y: 0 });
        },
        hasMenu: this.#menu !== null,
        name: dependencies.name(),
        pixmaps: () => {
          this.#pixmaps ??= pixmapsOf(this.#image);
          return this.#pixmaps;
        },
        toolTip: this.#toolTip,
      }));
    }

    #newMenu() {
      return new DbusMenu(
        () => (this.#menu === null ? [] : dependencies.menus.model(this.#menu)),
        (id) => {
          if (this.#menu !== null) {
            dependencies.menus.click(this.#menu, id);
          }
        },
      );
    }

    /** Listens for changes on the context menu and every submenu in it. */
    #watch() {
      for (const menu of this.#watched) {
        menu.off("changed", this.#menuChanged);
      }
      this.#watched = new Set();
      const visit = (menu: WatchedMenu) => {
        if (this.#watched.has(menu)) {
          return;
        }
        this.#watched.add(menu);
        menu.on("changed", this.#menuChanged);
        for (const item of menu.items) {
          if (item.submenu !== undefined) {
            visit(item.submenu);
          }
        }
      };
      if (this.#menu !== null && this.#leave !== undefined) {
        visit(this.#menu);
      }
    }
  }

  return Tray;
};

const imageOf = (image: NativeImage | string) =>
  typeof image === "string" ? nativeImage.createFromPath(image) : image;

/** The bus itself, which says when the tray leaves and comes back. */
const DAEMON = "org.freedesktop.DBus";

/**
 * Registers the item on `bus` with the tray, and with each tray that takes
 * over from it: one started again after a crash knows no items.
 */
const keepRegistered = async (bus: MessageBus) => {
  bus.on("message", ({ body, member, sender, type }: Message) => {
    if (
      type === MessageType.SIGNAL &&
      sender === DAEMON &&
      member === "NameOwnerChanged"
    ) {
      const [name, , owner] = body as [string, string, string];
      if (name === WATCHER && owner !== "") {
        void register(bus);
      }
    }
  });
  // Both sent at once, so nothing is left to send if the app destroys the tray.
  await Promise.all([
    bus.call(
      new Message({
        body: [
          `type='signal',sender='${DAEMON}',member='NameOwnerChanged',arg0='${WATCHER}'`,
        ],
        destination: DAEMON,
        interface: DAEMON,
        member: "AddMatch",
        path: "/org/freedesktop/DBus",
        signature: "s",
      }),
    ),
    register(bus),
  ]);
};

/** Registers the item at `/StatusNotifierItem` on `bus` with the tray. */
const register = async (bus: MessageBus) => {
  await bus.call(
    new Message({
      body: [ITEM_PATH],
      destination: WATCHER,
      interface: WATCHER,
      member: "RegisterStatusNotifierItem",
      path: "/StatusNotifierWatcher",
      signature: "s",
    }),
  );
};
