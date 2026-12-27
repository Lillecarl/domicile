import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { RowGroup } from "@domicile-desktop/sdk-component-library/RowGroup";
import { Select } from "@domicile-desktop/sdk-component-library/Select";

import { ColorWell } from "../ColorWell";
import type { OptionsPageProps, Report } from "../config-editor";
import type { SettingsHost } from "../host";
import { OpenRow } from "../OpenRow";
import { Page } from "../Page";
import { PAGES, PageId } from "../pages";
import { SettingRow } from "../SettingRow";
import { SwitchRow } from "../SwitchRow";
import { TextSetting } from "../TextSetting";
import { ThemeSelect } from "../ThemeSelect";
import { useThemes } from "../useThemes";

const MODES = [
  { label: "Dark", value: "dark" },
  { label: "Light", value: "light" },
] as const;

/** What the accent color's well shows while none is set. */
const UNSET_SHOWN_AS = "#808080";

const CONTRASTS = [
  { label: "Normal", value: "normal" },
  { label: "High", value: "high" },
] as const;

/** The fonts apps that follow the desktop's draw with. */
const FONTS = [
  {
    hint: "A font and its size, such as Inter 11, for apps that follow it.",
    key: "font_name",
    title: "Font",
  },
  {
    hint: "The font for code and terminals, such as Iosevka 12.",
    key: "monospace_font_name",
    title: "Fixed-width font",
  },
] as const;

const TEXT_SIZES = [
  { label: "Each app's own", value: "" },
  ...[85, 100, 115, 130, 150, 175, 200].map((percent) => ({
    label: `${percent.toString()}%`,
    value: percent.toString(),
  })),
];

/** The sizes offered, with a size the config file sets to another number. */
const textSizesWith = (percent: number | undefined) => {
  const own = percent?.toString() ?? "";
  return TEXT_SIZES.some(({ value }) => value === own)
    ? TEXT_SIZES
    : [...TEXT_SIZES, { label: `${own}%`, value: own }];
};

type Props = OptionsPageProps & {
  host: SettingsHost;
  report: Report;
  /** Whether Desktop options has any the other pages don't. */
  moreOptions: boolean;
  /** Opens another page. */
  onPage: (page: PageId) => void;
};

/** `theme`: mode, accent color, contrast, motion, icons and fonts. */
export const AppearancePage = ({
  editor,
  host,
  moreOptions,
  onPage,
  report,
  shellOptions,
  title,
}: Props) => {
  const { readOnly, set, settings } = editor;
  const { icons } = useThemes(host, report);
  const { theme } = settings;
  const disabled = readOnly !== undefined;
  return (
    <Page readOnly={readOnly} title={title}>
      <RowGroup>
        <SettingRow
          hint="The desktop, and every app that follows its theme."
          path={["theme", "mode"]}
          title="Theme"
        >
          <Select
            aria-label="Theme"
            disabled={disabled}
            onValueChange={(mode) => {
              set(["theme", "mode"], mode === "dark" ? undefined : mode);
            }}
            options={MODES}
            size="sm"
            value={theme.mode}
            width={36}
          />
        </SettingRow>
        <SettingRow
          hint="The color of buttons, links and whatever is selected."
          path={["theme", "accent_color"]}
          title="Accent color"
        >
          <ColorWell
            disabled={disabled}
            label="Accent color"
            onCommit={(color) => {
              set(["theme", "accent_color"], color);
            }}
            unsetShownAs={UNSET_SHOWN_AS}
            value={theme.accent_color}
          />
          {theme.accent_color !== undefined && !disabled && (
            <Button
              onClick={() => {
                set(["theme", "accent_color"], undefined);
              }}
              size="sm"
              variant="ghost"
            >
              Use each app's own
            </Button>
          )}
        </SettingRow>
        <SettingRow
          hint="High makes text and edges easier to see."
          path={["theme", "contrast"]}
          title="Contrast"
        >
          <Select
            aria-label="Contrast"
            disabled={disabled}
            onValueChange={(contrast) => {
              set(
                ["theme", "contrast"],
                contrast === "normal" ? undefined : contrast,
              );
            }}
            options={CONTRASTS}
            size="sm"
            value={theme.contrast}
            width={36}
          />
        </SettingRow>
        <SettingRow
          hint="The icons in the launcher, title bars and menus."
          path={["theme", "icon_theme"]}
          title="Icon theme"
        >
          <ThemeSelect
            disabled={disabled}
            label="Icon theme"
            onChange={(name) => {
              set(["theme", "icon_theme"], name);
            }}
            optional
            themes={icons}
            value={theme.icon_theme}
          />
        </SettingRow>
      </RowGroup>
      <RowGroup title="Fonts">
        {FONTS.map((font) => (
          <SettingRow
            hint={font.hint}
            key={font.key}
            path={["theme", font.key]}
            title={font.title}
          >
            <TextSetting
              disabled={disabled}
              label={font.title}
              onCommit={(text) => {
                const name = text.trim();
                set(["theme", font.key], name === "" ? undefined : name);
                return true;
              }}
              placeholder="Each app's own"
              value={theme[font.key] ?? ""}
            />
          </SettingRow>
        ))}
        <SettingRow
          hint="How large apps that follow it draw text."
          path={["theme", "text_scale_percent"]}
          title="Text size"
        >
          <Select
            aria-label="Text size"
            disabled={disabled}
            onValueChange={(chosen) => {
              // Base UI passes null when the list drops the config's own
              // size, which nobody chose.
              if (chosen !== null) {
                set(
                  ["theme", "text_scale_percent"],
                  chosen === "" ? undefined : Number(chosen),
                );
              }
            }}
            options={textSizesWith(theme.text_scale_percent)}
            size="sm"
            value={theme.text_scale_percent?.toString() ?? ""}
            width={36}
          />
        </SettingRow>
      </RowGroup>
      <RowGroup>
        <SwitchRow
          checked={theme.reduced_motion}
          disabled={disabled}
          hint="Cuts animations as short as they go."
          label="Reduce motion"
          onChange={(reduced) => {
            set(["theme", "reduced_motion"], reduced ? true : undefined);
          }}
          path={["theme", "reduced_motion"]}
        />
      </RowGroup>
      {shellOptions}
      {moreOptions && (
        <RowGroup>
          <OpenRow
            hint="What else this desktop lets you choose."
            onOpen={onPage}
            page={PageId.Shell}
            title={PAGES[PageId.Shell].title}
          />
        </RowGroup>
      )}
    </Page>
  );
};
