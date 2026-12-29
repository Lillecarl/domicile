import type { Option } from "@domicile-desktop/sdk/options";
import { optionProblem, readOption } from "@domicile-desktop/sdk/options";
import { RowGroup } from "@domicile-desktop/sdk-component-library/RowGroup";
import { Select } from "@domicile-desktop/sdk-component-library/Select";

import { css } from "../styled-system/css";
import type { ConfigPath } from "./config-document";
import { valueAt } from "./config-document";
import type { ConfigEditor } from "./config-editor";
import { ListSetting } from "./ListSetting";
import { SettingRow } from "./SettingRow";
import { SwitchRow } from "./SwitchRow";
import type { OptionGroup } from "./shell-options";
import { groupTitle } from "./shell-options";
import { TextSetting } from "./TextSetting";

type Props = {
  editor: ConfigEditor;
  groups: readonly OptionGroup[];
};

/**
 * A card for each of `groups`, with one control per option. See
 * `docs/WRITING-A-SHELL.md#options`.
 */
export const ShellOptionGroups = ({ editor, groups }: Props) =>
  groups.map(({ options, path }) => (
    <RowGroup
      key={path.join(".")}
      title={path.length === 0 ? undefined : groupTitle(path)}
    >
      {options.map(({ option, path: at }) => (
        <OptionRow
          editor={editor}
          key={at.join(".")}
          option={option}
          path={at}
        />
      ))}
    </RowGroup>
  ));

type OptionRowProps = {
  editor: ConfigEditor;
  option: Option;
  path: ConfigPath;
};

/** The control for one option. A value set back to its default is removed. */
const OptionRow = ({ editor, option, path }: OptionRowProps) => {
  const { readOnly, report, set, settings } = editor;
  const disabled = readOnly !== undefined;
  const given = valueAt(settings.shell_options, path.slice(1));
  switch (option.kind) {
    case "toggle":
      return (
        <SwitchRow
          checked={readOption(option, given)}
          disabled={disabled}
          label={option.label}
          onChange={(on) => {
            set(path, on === option.default ? undefined : on);
          }}
          path={path}
        />
      );
    case "choice":
      return (
        <SettingRow path={path} title={option.label}>
          <Select
            aria-label={option.label}
            disabled={disabled}
            onValueChange={(choice) => {
              set(path, choice === option.default ? undefined : choice);
            }}
            options={option.choices.map((choice) => ({
              label: choice,
              value: choice,
            }))}
            size="sm"
            value={readOption(option, given)}
            width={44}
          />
        </SettingRow>
      );
    case "number":
      return (
        <SettingRow path={path} title={option.label}>
          <TextSetting
            disabled={disabled}
            label={option.label}
            onCommit={(text) => {
              const number = Number(text.trim());
              const problem =
                text.trim() === ""
                  ? "Type a number"
                  : optionProblem(option, number);
              if (problem === undefined) {
                set(path, number === option.default ? undefined : number);
                return true;
              } else {
                report(`Not a value for ${option.label}`)(
                  `${text.trim()} ${problem}`.trim(),
                );
                return false;
              }
            }}
            value={readOption(option, given).toString()}
            width={28}
          />
        </SettingRow>
      );
    case "text":
      return (
        <SettingRow path={path} title={option.label}>
          <TextSetting
            disabled={disabled}
            label={option.label}
            onCommit={(text) => {
              set(path, text === option.default ? undefined : text);
              return true;
            }}
            value={readOption(option, given)}
          />
        </SettingRow>
      );
    case "list":
      return (
        <SettingRow path={path} title={option.label}>
          <ListSetting
            addButton="Add"
            addLabel={`Add to ${option.label}`}
            disabled={disabled}
            items={readOption(option, given)}
            onChange={(items) => {
              set(
                path,
                items.join("\n") === option.default.join("\n")
                  ? undefined
                  : items,
              );
            }}
          />
        </SettingRow>
      );
    case "theme":
      // Token overrides have no form; see "Theming" in
      // docs/guidelines/STYLING.md.
      return (
        <SettingRow path={path} title={option.label}>
          <span className={hintStyles}>Set in the config file</span>
        </SettingRow>
      );
  }
};

const hintStyles = css({ color: "muted", fontSize: "sm", margin: 0 });
