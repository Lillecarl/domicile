import { Switch } from "@domicile-desktop/sdk-component-library/Switch";
import { useId } from "react";

import type { ConfigPath } from "./config-document";
import { SettingRow } from "./SettingRow";

type Props = {
  label: string;
  hint?: string | undefined;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  /**
   * Where the setting is in the config, so the row says when a temporary
   * change differs from it.
   */
  path?: ConfigPath | undefined;
};

/** An on/off setting: its label and hint, with the switch beside them. */
export const SwitchRow = ({
  checked,
  disabled,
  hint,
  label,
  onChange,
  path,
}: Props) => {
  const id = useId();
  return (
    <SettingRow controlId={id} hint={hint} path={path} title={label}>
      <Switch
        checked={checked}
        disabled={disabled}
        hideLabel
        id={id}
        label={label}
        onCheckedChange={onChange}
      />
    </SettingRow>
  );
};
