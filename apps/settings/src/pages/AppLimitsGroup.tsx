import { RowGroup } from "@domicile-desktop/sdk-component-library/RowGroup";

import type { ConfigEditor } from "../config-editor";
import { SwitchRow } from "../SwitchRow";

/** Each `lockdown` switch, named for what it stops. */
const LIMITS = [
  { key: "disable_camera", label: "Use the camera" },
  { key: "disable_microphone", label: "Use the microphone" },
  { key: "disable_location", label: "Use your location" },
  { key: "disable_sound_output", label: "Play sound" },
  { key: "disable_printing", label: "Print" },
  { key: "disable_save_to_disk", label: "Save files" },
  { key: "disable_application_handlers", label: "Open other apps" },
] as const;

type Props = { editor: ConfigEditor };

/**
 * `lockdown`: what apps are asked not to do through the Lockdown portal. A
 * switch that is on lets them.
 */
export const AppLimitsGroup = ({ editor }: Props) => (
  <RowGroup
    note="Apps are asked to follow these. One that ignores them isn't stopped."
    title="Apps may"
  >
    {LIMITS.map(({ key, label }) => (
      <SwitchRow
        checked={!editor.settings.lockdown[key]}
        disabled={editor.readOnly !== undefined}
        key={key}
        label={label}
        onChange={(allowed) => {
          editor.set(["lockdown", key], allowed ? undefined : true);
        }}
        path={["lockdown", key]}
      />
    ))}
  </RowGroup>
);
