import { RowGroup } from "@domicile-desktop/sdk-component-library/RowGroup";

import { css } from "../../styled-system/css";
import type { ConfigEditor, OptionsPageProps } from "../config-editor";
import { parseNumber } from "../number-text";
import { Page } from "../Page";
import { SettingRow } from "../SettingRow";
import { TextSetting } from "../TextSetting";

/** `idle` and `lock`: when the screens go dark, when the desktop locks, and how it unlocks. */
export const PowerPage = ({
  editor,
  shellOptions,
  title,
}: OptionsPageProps) => {
  const { readOnly, set, settings, temporary } = editor;
  const { idle, lock } = settings;
  const disabled = readOnly !== undefined;
  return (
    <Page readOnly={readOnly} title={title}>
      <RowGroup>
        <SettingRow
          hint="The screens go dark after this long untouched. Empty keeps them on."
          path={["idle", "blank_after_seconds"]}
          title="Blank the screens after"
        >
          <TextSetting
            disabled={disabled}
            label="Blank the screens after (seconds)"
            onCommit={commitSeconds(editor, "blank_after_seconds")}
            placeholder="Never"
            value={idle.blank_after_seconds?.toString() ?? ""}
            width={28}
          />
          <span aria-hidden className={unitStyles}>
            seconds
          </span>
        </SettingRow>
      </RowGroup>
      <RowGroup title="Lock">
        <SettingRow
          hint="The desktop locks after this long untouched. Empty locks it only when you do."
          path={["idle", "lock_after_seconds"]}
          title="Lock after"
        >
          <TextSetting
            disabled={disabled}
            label="Lock after (seconds)"
            onCommit={commitSeconds(editor, "lock_after_seconds")}
            placeholder="Never"
            value={idle.lock_after_seconds?.toString() ?? ""}
            width={28}
          />
          <span aria-hidden className={unitStyles}>
            seconds
          </span>
        </SettingRow>
        <SettingRow
          hint={
            temporary
              ? "Which of the system's sign-in rules check your password. Leave empty unless you set up your own. You can change this only in your config file."
              : "Which of the system's sign-in rules check your password. Leave empty unless you set up your own."
          }
          path={["lock", "pam_service"]}
          title="Password check"
        >
          <TextSetting
            disabled={disabled || temporary}
            label="Password check"
            onCommit={(text) => {
              const service = text.trim();
              set(
                ["lock", "pam_service"],
                service === "" ? undefined : service,
              );
              return true;
            }}
            placeholder="domicile"
            value={lock.pam_service ?? ""}
          />
        </SettingRow>
      </RowGroup>
      {shellOptions}
    </Page>
  );
};

const unitStyles = css({ color: "muted", fontSize: "ui" });

/** Commits a whole number of seconds to `idle.<key>`, or removes it when empty. */
const commitSeconds =
  (
    { report, set }: ConfigEditor,
    key: "blank_after_seconds" | "lock_after_seconds",
  ) =>
  (text: string): boolean => {
    if (text.trim() === "") {
      set(["idle", key], undefined);
      return true;
    } else {
      return parseNumber(text, { integer: true, positive: true }).match({
        Err: (why) => {
          report("Not a number of seconds")(why);
          return false;
        },
        Ok: (seconds) => {
          set(["idle", key], seconds);
          return true;
        },
      });
    }
  };
