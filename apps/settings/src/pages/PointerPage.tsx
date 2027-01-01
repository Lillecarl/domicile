import { RowGroup } from "@domicile-desktop/sdk-component-library/RowGroup";
import { Select } from "@domicile-desktop/sdk-component-library/Select";

import type { ConfigPath } from "../config-document";
import type { ConfigEditor, OptionsPageProps, Report } from "../config-editor";
import type { SettingsHost } from "../host";
import { Page } from "../Page";
import { SettingRow } from "../SettingRow";
import { SliderSetting } from "../SliderSetting";
import { SwitchRow } from "../SwitchRow";
import { ThemeSelect } from "../ThemeSelect";
import { useThemes } from "../useThemes";

const RIGHT_CLICKS = [
  { label: "The touchpad's own way", value: "default" },
  { label: "Two fingers", value: "clickfinger" },
  { label: "The bottom-right corner", value: "button_areas" },
] as const;

/** The rows of a config with a pointer theme for each mode. */
const MODES = [
  { mode: "dark", title: "Pointer theme when dark" },
  { mode: "light", title: "Pointer theme when light" },
] as const;

/** The pointer's sizes, in logical pixels. */
const SIZES = [
  { label: "Normal", value: "" },
  { label: "Large", value: "36" },
  { label: "Extra large", value: "48" },
] as const;

type Props = OptionsPageProps & {
  host: SettingsHost;
  report: Report;
};

/**
 * `input.touchpad`, `input.mouse` and `theme`'s pointer: how each moves,
 * scrolls and clicks.
 */
export const PointerPage = ({
  editor,
  host,
  report,
  shellOptions,
  title,
}: Props) => {
  const { readOnly, set, settings } = editor;
  const { mouse, touchpad } = settings.input;
  const {
    cursor_hide_when_typing: hides,
    cursor_size: size,
    cursor_theme: theme,
  } = settings.theme;
  const { cursors } = useThemes(host, report);
  const disabled = readOnly !== undefined;
  return (
    <Page readOnly={readOnly} title={title}>
      <RowGroup title="Touchpad">
        <SpeedRow
          editor={editor}
          path={["input", "touchpad", "speed"]}
          title="Pointer speed"
          value={touchpad.speed}
        />
        <ScrollSpeedRow
          editor={editor}
          path={["input", "touchpad", "scroll_factor"]}
          title="Scroll speed"
          value={touchpad.scroll_factor}
        />
        <Toggle
          checked={touchpad.scroll_acceleration}
          editor={editor}
          fallback={true}
          hint="Pages scroll further the faster your fingers move."
          label="Speed up long scrolls"
          path={["input", "touchpad", "scroll_acceleration"]}
        />
        <Toggle
          checked={touchpad.natural_scroll}
          editor={editor}
          fallback={false}
          hint="The page moves with your fingers."
          label="Natural scrolling"
          path={["input", "touchpad", "natural_scroll"]}
        />
        <SwitchRow
          checked={touchpad.disable_while_typing !== "disabled"}
          disabled={disabled}
          hint="A palm on the touchpad doesn't move the pointer."
          label="Pause while typing"
          onChange={(pauses) => {
            set(
              ["input", "touchpad", "disable_while_typing"],
              pauses ? undefined : "disabled",
            );
          }}
          path={["input", "touchpad", "disable_while_typing"]}
        />
      </RowGroup>
      <RowGroup title="Touchpad clicks">
        <Toggle
          checked={touchpad.tap}
          editor={editor}
          fallback={true}
          label="Tap to click"
          path={["input", "touchpad", "tap"]}
        />
        <Toggle
          checked={touchpad.tap_drag}
          disabled={!touchpad.tap}
          editor={editor}
          fallback={true}
          label="Tap twice and hold to drag"
          path={["input", "touchpad", "tap_drag"]}
        />
        <Toggle
          checked={touchpad.drag_lock}
          disabled={!touchpad.tap || !touchpad.tap_drag}
          editor={editor}
          fallback={false}
          label="Keep dragging when a finger lifts"
          path={["input", "touchpad", "drag_lock"]}
        />
        <SettingRow
          path={["input", "touchpad", "click_method"]}
          title="Right-click with"
        >
          <Select
            aria-label="Right-click with"
            disabled={disabled}
            onValueChange={(method) => {
              set(
                ["input", "touchpad", "click_method"],
                method === "default" ? undefined : method,
              );
            }}
            options={RIGHT_CLICKS}
            size="sm"
            value={touchpad.click_method}
            width={56}
          />
        </SettingRow>
        <Toggle
          checked={touchpad.middle_emulation}
          editor={editor}
          fallback={false}
          label="Middle-click with both buttons"
          path={["input", "touchpad", "middle_emulation"]}
        />
      </RowGroup>
      <RowGroup title="Mouse">
        <SpeedRow
          editor={editor}
          path={["input", "mouse", "speed"]}
          title="Mouse speed"
          value={mouse.speed}
        />
        <ScrollSpeedRow
          editor={editor}
          path={["input", "mouse", "scroll_factor"]}
          title="Wheel speed"
          value={mouse.scroll_factor}
        />
        <SwitchRow
          checked={mouse.accel_profile === "adaptive"}
          disabled={disabled}
          hint="The pointer goes further the faster you move the mouse."
          label="Mouse acceleration"
          onChange={(accelerates) => {
            set(
              ["input", "mouse", "accel_profile"],
              accelerates ? undefined : "flat",
            );
          }}
          path={["input", "mouse", "accel_profile"]}
        />
        <Toggle
          checked={mouse.natural_scroll}
          editor={editor}
          fallback={false}
          label="Natural scrolling with a mouse"
          path={["input", "mouse", "natural_scroll"]}
        />
        <Toggle
          checked={mouse.middle_emulation}
          editor={editor}
          fallback={false}
          label="Middle-click with both mouse buttons"
          path={["input", "mouse", "middle_emulation"]}
        />
      </RowGroup>
      <RowGroup title="Pointer">
        {typeof theme === "object" ? (
          MODES.map(({ mode, title: name }) => (
            <SettingRow
              key={mode}
              path={["theme", "cursor_theme", mode]}
              title={name}
            >
              <ThemeSelect
                disabled={disabled}
                label={name}
                onChange={(chosen) => {
                  set(["theme", "cursor_theme", mode], chosen);
                }}
                optional={false}
                themes={cursors}
                value={theme[mode]}
              />
            </SettingRow>
          ))
        ) : (
          <SettingRow path={["theme", "cursor_theme"]} title="Pointer theme">
            <ThemeSelect
              disabled={disabled}
              label="Pointer theme"
              onChange={(chosen) => {
                set(["theme", "cursor_theme"], chosen);
              }}
              optional
              themes={cursors}
              value={theme}
            />
          </SettingRow>
        )}
        <SettingRow path={["theme", "cursor_size"]} title="Pointer size">
          <Select
            aria-label="Pointer size"
            disabled={disabled}
            onValueChange={(chosen) => {
              // Base UI passes null when the list drops the config's own
              // size, which nobody chose.
              if (chosen !== null) {
                set(
                  ["theme", "cursor_size"],
                  chosen === "" ? undefined : Number(chosen),
                );
              }
            }}
            options={sizesWith(size)}
            size="sm"
            value={size?.toString() ?? ""}
            width={36}
          />
        </SettingRow>
        <Toggle
          checked={hides}
          editor={editor}
          fallback={false}
          hint="Moving it shows it again."
          label="Hide the pointer while typing"
          path={["theme", "cursor_hide_when_typing"]}
        />
      </RowGroup>
      {shellOptions}
    </Page>
  );
};

type RowProps = {
  editor: ConfigEditor;
  path: ConfigPath;
};

/** A switch written as its key's boolean, and removed at its default. */
const Toggle = ({
  checked,
  disabled = false,
  editor: { readOnly, set },
  fallback,
  hint,
  label,
  path,
}: RowProps & {
  checked: boolean;
  /** Whether another setting leaves this one nothing to do. */
  disabled?: boolean | undefined;
  /** The key's default. */
  fallback: boolean;
  hint?: string | undefined;
  label: string;
}) => (
  <SwitchRow
    checked={checked}
    disabled={disabled || readOnly !== undefined}
    hint={hint}
    label={label}
    onChange={(on) => {
      set(path, on === fallback ? undefined : on);
    }}
    path={path}
  />
);

type ScaleProps = RowProps & { title: string; value: number };

/** A pointer speed, libinput's -1 to 1. */
const SpeedRow = ({
  editor: { readOnly, set },
  path,
  title,
  value,
}: ScaleProps) => (
  <SliderSetting
    disabled={readOnly !== undefined}
    ends={["Slow", "Fast"]}
    max={1}
    min={-1}
    onCommit={(speed) => {
      set(path, speed === 0 ? undefined : speed);
    }}
    path={path}
    step={0.1}
    title={title}
    value={value}
  />
);

/**
 * A scroll distance multiplier, from a quarter to four times. The slider
 * moves in doublings, so 1 is in its middle.
 */
const ScrollSpeedRow = ({
  editor: { readOnly, set },
  path,
  title,
  value,
}: ScaleProps) => (
  <SliderSetting
    disabled={readOnly !== undefined}
    ends={["Slow", "Fast"]}
    max={2}
    min={-2}
    onCommit={(doublings) => {
      set(
        path,
        doublings === 0 ? undefined : Number((2 ** doublings).toFixed(2)),
      );
    }}
    path={path}
    step={0.25}
    title={title}
    value={Math.log2(value)}
  />
);

/** The sizes to pick from, with the config's own if it is none of them. */
const sizesWith = (size: number | undefined) => {
  const own = size?.toString() ?? "";
  return SIZES.some(({ value }) => value === own)
    ? SIZES
    : [...SIZES, { label: `${own} pixels`, value: own }];
};
