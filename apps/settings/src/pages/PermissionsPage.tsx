import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { Drilldown } from "@domicile-desktop/sdk-component-library/Drilldown";
import { Input } from "@domicile-desktop/sdk-component-library/Input";
import { RowGroup } from "@domicile-desktop/sdk-component-library/RowGroup";
import { Select } from "@domicile-desktop/sdk-component-library/Select";
import { Tabs } from "@domicile-desktop/sdk-component-library/Tabs";
import { CaretRightIcon } from "@phosphor-icons/react/dist/ssr/CaretRight";
import { PlusIcon } from "@phosphor-icons/react/dist/ssr/Plus";
import { TrashIcon } from "@phosphor-icons/react/dist/ssr/Trash";
import { useState } from "react";

import { css } from "../../styled-system/css";
import { flex, grid, hstack } from "../../styled-system/patterns";
import type { Report } from "../config-editor";
import type { Extensions } from "../extensions";
import type {
  MediaDevices,
  MediaKind,
  Permission,
  Setting,
  SettingsHost,
  SitePermission,
  SiteSettings,
} from "../host";
import { PERMISSIONS } from "../host";
import { Notice } from "../Notice";
import { Page } from "../Page";
import {
  PERMISSION_TITLES,
  SETTING_OPTIONS,
  settingTitle,
} from "../permission-names";
import { SettingRow } from "../SettingRow";
import type { ExtensionNames } from "../site-groups";
import { siteName, sites, sitesWith } from "../site-groups";
import { useExtensionNames } from "../useExtensionNames";
import { useMediaDevices } from "../useMediaDevices";
import { useSiteSettings } from "../useSiteSettings";

type Props = {
  title: string;
  /** Goes back to the page that opened this one. */
  onBack: () => void;
  host: SettingsHost;
  extensions: Extensions;
  report: Report;
};

/**
 * Site permissions, kept by the engine: each permission and the sites with a
 * setting of their own for it, or each site and its permissions. Camera and
 * microphone also pick the device a site gets when it names none.
 */
export const PermissionsPage = ({
  extensions,
  host,
  onBack,
  report,
  title,
}: Props) => {
  const { failure, remove, set, settings } = useSiteSettings(host, report);
  const media = useMediaDevices(host, report);
  const names = useExtensionNames(extensions, report);
  return (
    <Page onBack={onBack} title={title}>
      {failure !== undefined && (
        <Notice tone="danger">
          Couldn't read site permissions:{" "}
          {failure instanceof Error ? failure.message : String(failure)}
        </Notice>
      )}
      {settings !== undefined && (
        <Tabs
          defaultValue="permission"
          label="Show by"
          tabs={[
            {
              content: (
                <ByPermission
                  devices={media.devices}
                  names={names}
                  onPrefer={media.prefer}
                  onSet={set}
                  report={report}
                  settings={settings}
                />
              ),
              label: "By permission",
              value: "permission",
            },
            {
              content: (
                <BySite
                  names={names}
                  onRemove={remove}
                  onSet={set}
                  settings={settings}
                />
              ),
              label: "By site",
              value: "site",
            },
          ]}
        />
      )}
    </Page>
  );
};

type ViewProps = {
  settings: SiteSettings;
  names: ExtensionNames;
  onSet: (site: SitePermission) => void;
};

type DeviceProps = {
  devices: MediaDevices | undefined;
  onPrefer: (kind: MediaKind, id: string) => void;
};

/** Each permission, opening onto the sites with a setting for it. */
const ByPermission = ({
  devices,
  names,
  onPrefer,
  onSet,
  report,
  settings,
}: ViewProps & DeviceProps & { report: Report }) => {
  const [open, setOpen] = useState<Permission | undefined>(undefined);
  return (
    <div className={viewStyles}>
      <Drilldown
        detail={
          open === undefined
            ? undefined
            : {
                content: (
                  <PermissionDetail
                    devices={devices}
                    names={names}
                    onPrefer={onPrefer}
                    onSet={onSet}
                    permission={open}
                    report={report}
                    settings={settings}
                  />
                ),
                title: PERMISSION_TITLES[open],
              }
        }
        onBack={() => {
          setOpen(undefined);
        }}
      >
        <RowGroup>
          <ul className={listStyles}>
            {PERMISSIONS.map((permission) => (
              <Entry
                count={plural(
                  sitesWith(settings, permission, names).length,
                  "site",
                )}
                key={permission}
                onOpen={() => {
                  setOpen(permission);
                }}
                title={PERMISSION_TITLES[permission]}
              />
            ))}
          </ul>
        </RowGroup>
      </Drilldown>
    </div>
  );
};

type PermissionDetailProps = ViewProps &
  DeviceProps & {
    permission: Permission;
    report: Report;
  };

/**
 * The sites with a setting for `permission`, a field to add one, and for a
 * camera or microphone the device sites get.
 */
const PermissionDetail = ({
  devices,
  names,
  onPrefer,
  onSet,
  permission,
  report,
  settings,
}: PermissionDetailProps) => {
  const fallback = settings.defaults[permission];
  const listed = sitesWith(settings, permission, names);
  const kind = mediaKindOf(permission);
  return (
    <RowGroup>
      {kind !== undefined && devices !== undefined && (
        <DeviceRow
          devices={kind === "camera" ? devices.cameras : devices.microphones}
          kind={kind}
          onPrefer={onPrefer}
          title={PERMISSION_TITLES[permission]}
        />
      )}
      <p className={hintStyles}>
        A site with no setting of its own gets {settingTitle(fallback)}. Setting
        a site to {settingTitle(fallback)} removes its own.
      </p>
      {listed.map(({ origin, setting }) => (
        <SettingRow key={origin} title={siteName(origin, names)}>
          <SettingSelect
            label={siteName(origin, names)}
            onChange={(next) => {
              onSet({ origin, permission, setting: next });
            }}
            value={setting}
          />
        </SettingRow>
      ))}
      <AddSite
        onAdd={(origin, setting) => {
          onSet({ origin, permission, setting });
        }}
        report={report}
      />
    </RowGroup>
  );
};

type BySiteProps = ViewProps & {
  /** Removes every setting of `origin`'s own. */
  onRemove: (origin: string) => void;
};

/** Each site with a setting of its own, opening onto its permissions. */
const BySite = ({ names, onRemove, onSet, settings }: BySiteProps) => {
  const [open, setOpen] = useState<string | undefined>(undefined);
  const listed = sites(settings, names);
  const shown = listed.find((site) => site.origin === open);
  return (
    <div className={viewStyles}>
      <Drilldown
        detail={
          open === undefined
            ? undefined
            : {
                content: (
                  <RowGroup>
                    <fieldset
                      aria-label={siteName(open, names)}
                      className={fieldsetStyles}
                    >
                      {PERMISSIONS.map((permission) => (
                        <SettingRow
                          hint={`Default: ${settingTitle(settings.defaults[permission])}`}
                          key={permission}
                          title={PERMISSION_TITLES[permission]}
                        >
                          <SettingSelect
                            label={PERMISSION_TITLES[permission]}
                            onChange={(setting) => {
                              onSet({ origin: open, permission, setting });
                            }}
                            value={
                              shown?.settings[permission] ??
                              settings.defaults[permission]
                            }
                          />
                        </SettingRow>
                      ))}
                    </fieldset>
                    <div className={removeStyles}>
                      <Button
                        beforeIcon={<TrashIcon size={14} />}
                        onClick={() => {
                          onRemove(open);
                          setOpen(undefined);
                        }}
                        size="sm"
                        variant="outline"
                      >
                        Remove site
                      </Button>
                    </div>
                  </RowGroup>
                ),
                title: siteName(open, names),
              }
        }
        onBack={() => {
          setOpen(undefined);
        }}
      >
        <RowGroup>
          {listed.length === 0 ? (
            <p className={hintStyles}>
              No site has a setting of its own. Sites get one when you answer
              their request, or under By permission.
            </p>
          ) : (
            <ul className={listStyles}>
              {listed.map((site) => (
                <Entry
                  count={plural(site.own, "permission")}
                  key={site.origin}
                  onOpen={() => {
                    setOpen(site.origin);
                  }}
                  title={siteName(site.origin, names)}
                />
              ))}
            </ul>
          )}
        </RowGroup>
      </Drilldown>
    </div>
  );
};

type EntryProps = {
  title: string;
  count: string;
  onOpen: () => void;
};

/** A row that opens a detail view. */
const Entry = ({ count, onOpen, title }: EntryProps) => (
  <li>
    <button className={entryStyles} onClick={onOpen} type="button">
      <span className={entryTitleStyles}>{title}</span>
      <span className={countStyles}>{count}</span>
      <CaretRightIcon size={14} />
    </button>
  </li>
);

type DeviceRowProps = {
  devices: MediaDevices["cameras"];
  kind: MediaKind;
  onPrefer: (kind: MediaKind, id: string) => void;
  title: string;
};

/** The device a site gets when it does not ask for a particular one. */
const DeviceRow = ({ devices, kind, onPrefer, title }: DeviceRowProps) => (
  <SettingRow
    hint="For sites that don't ask for a particular one."
    title="Device"
  >
    {devices[0] === undefined ? (
      <span className={hintStyles}>None connected</span>
    ) : (
      <Select
        aria-label={`${title} device`}
        onValueChange={(id) => {
          if (id !== null) {
            onPrefer(kind, id);
          }
        }}
        options={devices.map(({ id, name }) => ({ label: name, value: id }))}
        size="sm"
        value={devices[0].id}
        width={56}
      />
    )}
  </SettingRow>
);

/** The kind of device `permission` grants, if it grants one. */
const mediaKindOf = (permission: Permission): MediaKind | undefined => {
  switch (permission) {
    case "camera":
    case "microphone":
      return permission;
    case "location":
    case "notifications":
    case "clipboard":
    case "midi":
    case "window-management":
    case "local-fonts":
    case "idle-detection":
    case "automatic-downloads":
      return undefined;
  }
};

type SettingSelectProps = {
  label: string;
  value: Setting;
  onChange: (setting: Setting) => void;
};

/** Ask, allow or block. */
const SettingSelect = ({ label, onChange, value }: SettingSelectProps) => (
  <Select
    aria-label={label}
    onValueChange={(setting) => {
      if (setting !== null) {
        onChange(setting);
      }
    }}
    options={SETTING_OPTIONS}
    size="sm"
    value={value}
    width={28}
  />
);

type AddSiteProps = {
  onAdd: (origin: string, setting: Setting) => void;
  report: Report;
};

/** A site's address and the setting to give it. */
const AddSite = ({ onAdd, report }: AddSiteProps) => {
  const [address, setAddress] = useState("");
  const [setting, setSetting] = useState<Setting>("allow");
  const add = () => {
    const origin = originOf(address);
    if (origin === undefined) {
      report("Not a site")(`${address} is not a web address`);
    } else {
      onAdd(origin, setting);
      setAddress("");
    }
  };
  return (
    <div className={addStyles}>
      <Input
        aria-label="Add a site"
        onChange={(event) => {
          setAddress(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            add();
          }
        }}
        placeholder="meet.example.com"
        size="sm"
        value={address}
      />
      <SettingSelect
        label="New site's setting"
        onChange={setSetting}
        value={setting}
      />
      <Button
        beforeIcon={<PlusIcon size={14} />}
        onClick={add}
        size="sm"
        variant="outline"
      >
        Add site
      </Button>
    </div>
  );
};

/** This computer's own names and addresses, which are served over http. */
const LOOPBACK = /^(?:(?:.+\.)?localhost|127(?:\.\d+){3}|\[::1\])$/;

/**
 * The origin of a typed address. One that names no scheme takes https, or
 * http on this computer.
 */
const originOf = (address: string): string | undefined => {
  const trimmed = address.trim();
  if (trimmed.includes("://")) {
    return URL.parse(trimmed)?.origin;
  } else {
    const url = URL.parse(`https://${trimmed}`);
    return url !== null && LOOPBACK.test(url.hostname)
      ? new URL(url.origin.replace("https", "http")).origin
      : url?.origin;
  }
};

const plural = (count: number, noun: string): string =>
  count === 0 ? `No ${noun}s` : `${count} ${noun}${count === 1 ? "" : "s"}`;

const viewStyles = css({ paddingBlockStart: 4 });

const listStyles = flex({
  direction: "column",
  gap: 0.5,
  listStyle: "none",
  margin: 0,
  padding: 0,
});

const entryStyles = hstack({
  "& svg": { color: "muted" },
  backgroundColor: {
    _hover: "color-mix(in oklab, {colors.foreground} 6%, transparent)",
    base: "transparent",
  },
  borderRadius: "md",
  borderStyle: "none",
  color: "foreground",
  cursor: "pointer",
  fontFamily: "inherit",
  gap: 3,
  inlineSize: "calc(100% + {spacing.6})",
  // The words line up with the other rows; the wash reaches past them.
  marginInline: -3,
  paddingBlock: 2.5,
  paddingInline: 3,
  textAlign: "start",
  transition: "background-color {durations.fast} {easings.out}",
});

const entryTitleStyles = css({ flexGrow: 1, fontSize: "sm" });

const countStyles = css({ color: "muted", fontSize: "xs" });

const hintStyles = css({ color: "muted", fontSize: "xs", margin: 0 });

const fieldsetStyles = flex({
  border: "none",
  direction: "column",
  margin: 0,
  padding: 0,
});

const removeStyles = flex({
  borderBlockStart: "1px solid {colors.border}",
  justify: "flex-end",
  paddingBlockStart: 3,
});

const addStyles = grid({
  alignItems: "center",
  borderBlockStart: "1px solid {colors.border}",
  gap: 2,
  gridTemplateColumns: "minmax(0, 1fr) auto auto",
  paddingBlockStart: 3,
});
