import { ProfileChip } from "@domicile-desktop/manganese-browser/ProfileChip";
import type { watchMenu } from "@domicile-desktop/sdk/dbusmenu";
import type { BrowserProfile } from "@domicile-desktop/sdk/desktop/browser";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type {
  Extension,
  ExtensionPopup,
  ExtensionSettings,
  InstalledExtension,
} from "@domicile-desktop/sdk/extension";
import { logger } from "@domicile-desktop/sdk/logger";
import type { TrayItem } from "@domicile-desktop/sdk/tray";
import { Accordion } from "@domicile-desktop/sdk-component-library/Accordion";
import { AnimatedGearIcon } from "@domicile-desktop/sdk-component-library/AnimatedGearIcon";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { EmptyState } from "@domicile-desktop/sdk-component-library/EmptyState";
import { IconButton } from "@domicile-desktop/sdk-component-library/IconButton";
import { List, ListRow } from "@domicile-desktop/sdk-component-library/ListRow";
import { Menu } from "@domicile-desktop/sdk-component-library/Menu";
import {
  Panel,
  PanelAction,
} from "@domicile-desktop/sdk-component-library/Panel";
import { PanelFooter } from "@domicile-desktop/sdk-component-library/PanelFooter";
import { PanelNote } from "@domicile-desktop/sdk-component-library/PanelNote";
import { PanelSection } from "@domicile-desktop/sdk-component-library/PanelSection";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import { CaretDownIcon } from "@phosphor-icons/react/dist/ssr/CaretDown";
import { DotsThreeIcon } from "@phosphor-icons/react/dist/ssr/DotsThree";
import { LockIcon } from "@phosphor-icons/react/dist/ssr/Lock";
import { PushPinIcon } from "@phosphor-icons/react/dist/ssr/PushPin";
import { PuzzlePieceIcon } from "@phosphor-icons/react/dist/ssr/PuzzlePiece";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

import { css } from "../styled-system/css";
import { center } from "../styled-system/patterns";
import { useActionMenu } from "./extensions/useActionMenu";
import type { MenuIcons } from "./menu-icons";
import {
  extensionKey,
  statusNotifierKey,
  TrayEntryKind,
  trayEntries,
} from "./tray-entry";
import { useItemMenu } from "./useItemMenu";

const log = logger("tray");

/** What a locked setting says while the pointer rests on it. */
const SET_IN_CONFIG = "Set in your config";

/** A row of the menu: an application's icon or an installed extension. */
enum TrayIconKind {
  App,
  Extension,
}

const TrayIcon = {
  App: (item: TrayItem) => ({
    item,
    key: statusNotifierKey(item.id),
    kind: TrayIconKind.App as const,
  }),
  Extension: (extension: InstalledExtension) => ({
    extension,
    key: extensionKey(extension.id),
    kind: TrayIconKind.Extension as const,
  }),
};

type TrayIcon = ReturnType<(typeof TrayIcon)[keyof typeof TrayIcon]>;

type Props = {
  /** Where clicks and changes are sent. */
  domicile: Domicile;
  /** The extensions with an action, for their popups and badges. */
  extensions: readonly Extension[];
  /** Every installed extension, switched on or off. */
  installed: readonly InstalledExtension[];
  /** The applications' icons. */
  items: readonly TrayItem[];
  /** Extension `id`'s action was clicked, from its row. */
  onActivate: (id: string) => void;
  /** Open an extension's popup. */
  onOpen: (popup: ExtensionPopup) => void;
  /** Put icon `key` back in the tray. */
  onPin: (key: string) => void;
  /** Open the Settings app. */
  onSettings: () => void;
  /** Keep icon `key` out of the tray. */
  onUnpin: (key: string) => void;
  /** The tray's order of icon keys; see `useTrayOrder`. */
  order: readonly string[];
  /**
   * The last focused page's browser profile, whose switches the menu shows;
   * `undefined` before the engine lists profiles.
   */
  profile: BrowserProfile | undefined;
  /** The keys of the icons kept out of the tray. */
  unpinned: ReadonlySet<string>;
  /** Injectable so tests can answer for the applications' menus. */
  watch?: typeof watchMenu | undefined;
  /** Injectable so tests can answer for the menus' icons. */
  icons?: MenuIcons | undefined;
};

/**
 * The button at the end of the tray, and its menu of every tray icon,
 * applications' and every installed extension's, grouped by where it is: in
 * the tray in the tray's order, hidden from it, or switched off, folded away.
 * A row shows its pin and `⋯` menu only under the pointer. An extension's `⋯`
 * menu turns it on or off in the last focused page's browser profile, named
 * in the header, and holds its options, what it can read, and uninstalling.
 *
 * Clicking a row does what clicking its icon does. A hidden extension's popup
 * opens from the tray, where its icon shows while it is open.
 */
export const TrayIconsMenu = ({
  domicile,
  extensions,
  icons,
  installed,
  items,
  onActivate,
  onOpen,
  onPin,
  onSettings,
  onUnpin,
  order,
  profile,
  unpinned,
  watch,
}: Props) => {
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const changed = useChangedExtensions(domicile, open ? profile : undefined);
  const actions = new Map(extensions.map((action) => [action.id, action]));
  const groups = groupIcons(items, extensions, installed, order, profile);
  /** Closes the menu, and forgets the failure it showed. */
  const close = () => {
    setOpen(false);
    setFailure(undefined);
  };
  /** Runs `request`, saying `what` failed if it is refused. */
  const ask = (what: string, request: Promise<void>) => {
    request.then(
      () => {
        setFailure(undefined);
        changed.reload();
      },
      (error: unknown) => {
        log.error(`Couldn't ${what}`, error);
        setFailure({
          detail: error instanceof Error ? error.message : String(error),
          what,
        });
      },
    );
  };
  const pinOf = (key: string, name: string) =>
    unpinned.has(key) ? (
      <IconButton
        label={`Pin ${name}`}
        onClick={() => {
          onPin(key);
        }}
        size="sm"
      >
        <PushPinIcon />
      </IconButton>
    ) : (
      <IconButton
        label={`Unpin ${name}`}
        onClick={() => {
          onUnpin(key);
        }}
        size="sm"
      >
        <PushPinIcon weight="fill" />
      </IconButton>
    );
  const row = (icon: TrayIcon) => {
    switch (icon.kind) {
      case TrayIconKind.App: {
        const { item } = icon;
        return (
          <AppRow
            domicile={domicile}
            icons={icons}
            item={item}
            key={icon.key}
            onClose={close}
            pin={pinOf(icon.key, item.title)}
            watch={watch}
          />
        );
      }
      case TrayIconKind.Extension: {
        const { extension } = icon;
        const on = isOn(extension, profile);
        return (
          <ExtensionRow
            action={on ? actions.get(extension.id) : undefined}
            ask={ask}
            changed={changed.ids.includes(extension.id)}
            domicile={domicile}
            extension={extension}
            key={icon.key}
            on={on}
            onActivate={(action) => {
              close();
              onActivate(action.id);
              domicile.extensions.activate(action.id);
              if (action.popup !== undefined) {
                onOpen({
                  id: action.id,
                  popup: action.popup,
                  profile: action.profile,
                });
              }
            }}
            onReset={() => {
              if (profile !== undefined) {
                ask(
                  `reset ${extension.name} in ${profile.name}`,
                  domicile.browser.resetExtension(profile.id, extension.id),
                );
              }
            }}
            onSettings={onSettings}
            onSwitch={(to) => {
              if (profile !== undefined) {
                ask(
                  `switch ${extension.name} ${to ? "on" : "off"} in ${profile.name}`,
                  domicile.browser.setExtensionEnabled(
                    profile.id,
                    extension.id,
                    to,
                  ),
                );
              }
            }}
            pin={on ? pinOf(icon.key, extension.name) : undefined}
            switchable={profile !== undefined}
          />
        );
      }
    }
  };
  return (
    <Popover
      align="end"
      onOpenChange={(opening) => {
        if (opening) {
          setOpen(true);
        } else {
          close();
        }
      }}
      open={open}
      side="bottom"
      tone="overPhoto"
      trigger={
        <Button label="All tray icons" size="sm" variant="ghost">
          <span className={caretStyles}>
            <CaretDownIcon aria-hidden size={12} weight="bold" />
          </span>
        </Button>
      }
    >
      <Panel title="Tray icons" width="standard">
        {failure !== undefined && (
          <PanelNote detail={failure.detail} tone="warning">
            {`Couldn't ${failure.what}`}
          </PanelNote>
        )}
        {items.length === 0 && installed.length === 0 && (
          <EmptyState
            hint="Apps and extensions with an icon show up here."
            icon={PuzzlePieceIcon}
            title="Nothing in the tray"
          />
        )}
        {profile !== undefined && (
          <PanelAction>
            <ProfileChip profile={profile} />
          </PanelAction>
        )}
        {[
          {
            label: "In the tray",
            shown: groups.on.filter((icon) => !unpinned.has(icon.key)),
          },
          {
            label: "Hidden",
            shown: groups.on.filter((icon) => unpinned.has(icon.key)),
          },
        ].map(
          ({ label, shown }) =>
            shown.length > 0 && (
              <PanelSection key={label} label={label} quiet>
                <List>{shown.map((icon) => row(icon))}</List>
              </PanelSection>
            ),
        )}
        {groups.off.length > 0 && (
          <Accordion
            items={[
              {
                content: (
                  <List>
                    {groups.off.map((extension) =>
                      row(TrayIcon.Extension(extension)),
                    )}
                  </List>
                ),
                label: `${String(groups.off.length)} turned off`,
                value: "off",
              },
            ]}
            size="sm"
          />
        )}
        <PanelFooter
          action={
            <Button
              beforeIcon={<AnimatedGearIcon size={14} />}
              onClick={() => {
                close();
                onSettings();
              }}
              rounded
              size="xs"
              variant="ghost"
            >
              Settings
            </Button>
          }
        />
      </Panel>
    </Popover>
  );
};

/**
 * The extensions a temporary change switches in `profile` apart from the
 * config, read again whenever the engine lists the profile again, as when a
 * switch changed here or in Settings; none while `profile` is `undefined`.
 */
const useChangedExtensions = (
  domicile: Domicile,
  profile: BrowserProfile | undefined,
) => {
  const [ids, setIds] = useState<readonly string[]>([]);
  const read = useCallback(
    (of: BrowserProfile | undefined) => {
      if (of === undefined) {
        setIds([]);
      } else {
        domicile.browser
          .changedExtensions(of.id)
          .then(setIds, (error: unknown) => {
            log.error("Couldn't read the temporary changes", error);
          });
      }
    },
    [domicile],
  );
  useEffect(() => {
    read(profile);
  }, [read, profile]);
  return {
    ids,
    reload: () => {
      read(profile);
    },
  };
};

/** A request the engine refused: what it was, and the engine's words. */
type Failure = { detail: string; what: string };

/**
 * Whether `extension` is on in `profile`, or, before the engine lists
 * profiles, wherever the engine says it is.
 */
const isOn = (
  extension: InstalledExtension,
  profile: BrowserProfile | undefined,
): boolean =>
  profile === undefined
    ? extension.enabled
    : profile.enabledExtensions.includes(extension.id);

/**
 * The menu's rows: `on`, every application and every extension switched on,
 * in the tray's `order`, then those on with no icon in the tray; and `off`,
 * the extensions switched off, as installed.
 */
const groupIcons = (
  items: readonly TrayItem[],
  extensions: readonly Extension[],
  installed: readonly InstalledExtension[],
  order: readonly string[],
  profile: BrowserProfile | undefined,
): { off: readonly InstalledExtension[]; on: readonly TrayIcon[] } => {
  const on = installed.filter((extension) => isOn(extension, profile));
  const placed = trayEntries(items, extensions, order).flatMap<TrayIcon>(
    (entry) => {
      switch (entry.kind) {
        case TrayEntryKind.StatusNotifier: {
          return [TrayIcon.App(entry.item)];
        }
        case TrayEntryKind.Extension: {
          // An action the engine has not yet listed installed waits for it.
          const extension = on.find(({ id }) => id === entry.extension.id);
          return extension === undefined ? [] : [TrayIcon.Extension(extension)];
        }
      }
    },
  );
  const keys = new Set(placed.map(({ key }) => key));
  return {
    off: installed.filter((extension) => !isOn(extension, profile)),
    on: [
      ...placed,
      ...on
        .map((extension) => TrayIcon.Extension(extension))
        .filter(({ key }) => !keys.has(key)),
    ],
  };
};

type AppRowProps = Pick<Props, "icons" | "watch"> & {
  domicile: Domicile;
  item: TrayItem;
  /** Closes the tray's menu. */
  onClose: () => void;
  /** Its pin button. */
  pin: ReactNode;
};

/**
 * An application's row. A click is its icon's primary click; a right click
 * anywhere on it opens its own menu there.
 */
const AppRow = ({
  domicile,
  icons,
  item,
  onClose,
  pin,
  watch,
}: AppRowProps) => {
  const menu = useItemMenu(domicile, item, watch, icons);
  const picture = useRef<HTMLSpanElement>(null);
  return (
    <ListRow
      // The menu beside the row's button, so its clicks don't bubble into it.
      actions={
        <>
          {pin}
          {menu.opened}
        </>
      }
      endOnHover
      icon={
        <span className={pictureStyles} ref={picture}>
          {item.icon === undefined ? (
            <span className={letterStyles}>{item.title.slice(0, 1)}</span>
          ) : (
            <img alt="" className={iconStyles} src={item.icon} />
          )}
        </span>
      }
      label={item.title}
      onPress={() => {
        if (item.itemIsMenu) {
          const { bottom, left } = (
            picture.current as HTMLSpanElement
          ).getBoundingClientRect();
          menu.show({ x: left, y: bottom });
        } else {
          onClose();
          domicile.tray.activate(item.id, "primary");
        }
      }}
      onSecondaryPress={menu.show}
    />
  );
};

type ExtensionRowProps = {
  /** Its action, while it has one in the tray. */
  action: Extension | undefined;
  /** Runs a request, saying what failed if it is refused. */
  ask: (what: string, request: Promise<void>) => void;
  domicile: Domicile;
  extension: InstalledExtension;
  /** Whether it is on in the profile the menu shows. */
  on: boolean;
  /** A temporary change switches it apart from the config. */
  changed: boolean;
  /** Its row was clicked: click `action`. */
  onActivate: (action: Extension) => void;
  /** Open the Settings app. */
  onSettings: () => void;
  /** Switch it on or off in the profile the menu shows. */
  onSwitch: (on: boolean) => void;
  /** Put it back as the config switches it. */
  onReset: () => void;
  /** Its pin button, while it is on. */
  pin: ReactNode;
  /** It can be switched: false before the engine lists profiles. */
  switchable: boolean;
};

/**
 * An installed extension's row: its `⋯` menu and its pin while it is on, both
 * under the pointer. One that is off is dimmed. Its icon is its manifest's,
 * so it shows while it is off.
 */
const ExtensionRow = ({
  action,
  ask,
  changed,
  domicile,
  extension,
  on,
  onActivate,
  onReset,
  onSettings,
  onSwitch,
  pin,
  switchable,
}: ExtensionRowProps) => {
  const [uninstalling, setUninstalling] = useState(false);
  const { id, name } = extension;
  const controls = (
    <>
      <ExtensionMore
        ask={ask}
        domicile={domicile}
        extension={extension}
        on={on}
        onSettings={onSettings}
        onSwitch={switchable ? onSwitch : undefined}
        onUninstall={() => {
          setUninstalling(true);
        }}
      />
      {pin}
    </>
  );
  const icon = <img alt="" className={iconStyles} src={extension.icon} />;
  const confirm = uninstalling && (
    <div className={confirmStyles}>
      <span>{`Uninstall ${name}?`}</span>
      <span className={confirmButtonsStyles}>
        <Button
          onClick={() => {
            setUninstalling(false);
          }}
          rounded
          size="xs"
          variant="ghost"
        >
          Cancel
        </Button>
        <Button
          onClick={() => {
            setUninstalling(false);
            ask(`uninstall ${name}`, domicile.extensions.uninstall(id));
          }}
          rounded
          size="xs"
          variant="danger"
        >
          Uninstall
        </Button>
      </span>
    </div>
  );
  const differs = changed && (
    <span className={changedStyles}>
      Changed from your config
      <Button
        label={`Reset ${name}`}
        onClick={onReset}
        rounded
        size="xs"
        variant="ghost"
      >
        Reset
      </Button>
    </span>
  );
  return action === undefined ? (
    <ListRow end={controls} endOnHover icon={icon} label={name} muted={!on}>
      {differs}
      {confirm}
    </ListRow>
  ) : (
    <ActionRow
      action={action}
      controls={controls}
      domicile={domicile}
      icon={icon}
      onActivate={onActivate}
    >
      {differs}
      {confirm}
    </ActionRow>
  );
};

type ActionRowProps = Pick<ExtensionRowProps, "domicile" | "onActivate"> & {
  action: Extension;
  /** What goes below its label. */
  children: ReactNode;
  /** Its `⋯` menu and pin. */
  controls: ReactNode;
  icon: ReactNode;
};

/**
 * The row of an extension with an action. A click is its icon's click; a
 * right click anywhere on it opens the action's menu there.
 */
const ActionRow = ({
  action,
  children,
  controls,
  domicile,
  icon,
  onActivate,
}: ActionRowProps) => {
  const menu = useActionMenu(domicile, action);
  return (
    <ListRow
      // The menu beside the row's button, so its clicks don't bubble into it.
      actions={
        <>
          {controls}
          {menu.opened}
        </>
      }
      endOnHover
      icon={icon}
      label={action.name}
      onPress={() => {
        onActivate(action);
      }}
      onSecondaryPress={menu.show}
    >
      {children}
    </ListRow>
  );
};

type ExtensionMoreProps = {
  ask: (what: string, request: Promise<void>) => void;
  domicile: Domicile;
  extension: InstalledExtension;
  /** Whether it is on in the profile the menu shows. */
  on: boolean;
  onSettings: () => void;
  /** Turns it on or off; `undefined` while it can't be. */
  onSwitch: ((on: boolean) => void) | undefined;
  /** Uninstall… was chosen: ask first. */
  onUninstall: () => void;
};

/**
 * An extension's `⋯` menu: turning it on or off, its options page, what it
 * can read, and the settings it can use. What the desk's config sets is locked, with a lock and
 * a word on why.
 */
const ExtensionMore = ({
  ask,
  domicile,
  extension,
  on,
  onSettings,
  onSwitch,
  onUninstall,
}: ExtensionMoreProps) => {
  const {
    configured,
    fileAccess,
    fromConfig,
    id,
    name,
    optionsUrl,
    siteAccess,
    userScripts,
  } = extension;
  const configure = (settings: ExtensionSettings) => {
    ask(`change ${name}`, domicile.extensions.configure(id, settings));
  };
  const locked = (setting: InstalledExtension["configured"][number]) =>
    configured.includes(setting);
  const lock = (setting: InstalledExtension["configured"][number]) =>
    locked(setting)
      ? { disabled: true, icon: lockIcon, title: SET_IN_CONFIG }
      : {};
  return (
    <Menu
      trigger={
        <IconButton label={`More for ${name}`} size="sm">
          <DotsThreeIcon weight="bold" />
        </IconButton>
      }
    >
      <Menu.Item
        disabled={onSwitch === undefined}
        onClick={
          onSwitch === undefined
            ? undefined
            : () => {
                onSwitch(!on);
              }
        }
      >
        {on ? "Turn off" : "Turn on"}
      </Menu.Item>
      <Menu.Separator />
      {optionsUrl !== undefined && (
        <Menu.Item
          onClick={() => {
            domicile.browser.open(optionsUrl);
          }}
        >
          Options
        </Menu.Item>
      )}
      {siteAccess !== undefined && (
        <Menu.Submenu
          disabled={locked("siteAccess")}
          icon={locked("siteAccess") ? lockIcon : undefined}
          label="Can read websites"
        >
          <Menu.RadioGroup
            onValueChange={(chosen: string) => {
              if (chosen === "specific_sites") {
                onSettings();
              } else if (chosen === "on_click" || chosen === "all_sites") {
                configure({ siteAccess: chosen });
              } else {
                throw new Error(`tray: no site access ${chosen}`);
              }
            }}
            value={siteAccess}
          >
            <Menu.RadioItem value="on_click">
              Only when you click it
            </Menu.RadioItem>
            <Menu.RadioItem value="all_sites">On all sites</Menu.RadioItem>
            <Menu.RadioItem value="specific_sites">
              On sites you choose…
            </Menu.RadioItem>
          </Menu.RadioGroup>
        </Menu.Submenu>
      )}
      {fileAccess !== undefined && (
        <Menu.CheckboxItem
          checked={fileAccess}
          onCheckedChange={(checked) => {
            configure({ fileAccess: checked });
          }}
          {...lock("fileAccess")}
        >
          Allow on local files
        </Menu.CheckboxItem>
      )}
      {userScripts !== undefined && (
        <Menu.CheckboxItem
          checked={userScripts}
          onCheckedChange={(checked) => {
            configure({ userScripts: checked });
          }}
          {...lock("userScripts")}
        >
          Allow user scripts
        </Menu.CheckboxItem>
      )}
      {!fromConfig && (
        <>
          <Menu.Separator />
          <Menu.Item onClick={onUninstall}>Uninstall…</Menu.Item>
        </>
      )}
    </Menu>
  );
};

/** Marks a setting the desk's config sets. */
const lockIcon = <LockIcon aria-label={SET_IN_CONFIG} role="img" />;

// Chrome's 16px toolbar icon size, as the tray's icons.
const pictureStyles = css({ display: "flex" });

const iconStyles = css({ blockSize: 4, inlineSize: 4, objectFit: "contain" });

// The same box as an icon, for an application without one.
const letterStyles = center({
  blockSize: 4,
  fontSize: "ui",
  inlineSize: 4,
});

// The caret, in the box of a tray icon.
const caretStyles = center({ blockSize: 4, inlineSize: 4 });

const changedStyles = css({
  alignItems: "center",
  color: "warning",
  display: "flex",
  fontSize: "xs",
  gap: 1,
});

const confirmStyles = css({
  alignItems: "center",
  display: "flex",
  gap: 2,
  justifyContent: "space-between",
  textStyle: "panelDetail",
});

const confirmButtonsStyles = css({ display: "flex", gap: 1 });
