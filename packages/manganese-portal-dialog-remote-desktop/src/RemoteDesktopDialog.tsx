import { deviceNames } from "@domicile-desktop/manganese-portal-dialog/device-names";
import type { PortalDialogProps } from "@domicile-desktop/manganese-portal-dialog/portal-dialog-props";
import type { Presence } from "@domicile-desktop/manganese-portal-dialog/presence";
import type {
  Devices,
  PortalAnswer,
  PortalKind,
  RemoteDesktopBody,
} from "@domicile-desktop/sdk/portal";
import { PortalAnswer as Answer } from "@domicile-desktop/sdk/portal";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { ModalDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { Switch } from "@domicile-desktop/sdk-component-library/Switch";
import { useState } from "react";
import { css } from "../styled-system/css";
import { flex } from "../styled-system/patterns";

const LABELS = {
  keyboard: "Keyboard",
  pointer: "Pointer",
  touchscreen: "Touchscreen",
} as const;

/** {@link RemoteDesktopDialog}, drawn for a {@link PortalKind.RemoteDesktop} request. */
export const RemoteDesktopPortalDialog = ({
  answer,
  asker,
  presence,
  request,
  screen,
}: PortalDialogProps<PortalKind.RemoteDesktop>) => (
  <RemoteDesktopDialog
    answer={answer}
    asker={asker}
    body={request.body}
    presence={presence}
    screen={screen}
  />
);

type Props = {
  answer: (answer: PortalAnswer) => void;
  /** Who asks, as the dialog names them. */
  asker: string;
  body: RemoteDesktopBody;
  /** Whether it is up; see {@link Presence}. */
  presence: Presence;
  screen: string | undefined;
};

/**
 * Which devices, and the clipboard, an application may control. Offers only
 * what it asked for, all on. Dismissing it denies.
 */
export const RemoteDesktopDialog = ({
  answer,
  asker,
  body,
  presence,
  screen,
}: Props) => {
  const [devices, setDevices] = useState<Devices>(body.devices);
  const [clipboard, setClipboard] = useState(body.clipboard);
  return (
    <ModalDialog
      closeButton={false}
      footer={
        <>
          <Button
            onClick={() => {
              answer(Answer.Canceled());
            }}
            variant="outline"
          >
            Deny
          </Button>
          <Button
            onClick={() => {
              answer(Answer.RemoteDesktop(devices, clipboard));
            }}
          >
            Allow
          </Button>
        </>
      }
      onOpenChange={(open) => {
        if (!open) {
          answer(Answer.Canceled());
        }
      }}
      {...presence}
      screen={screen}
      title="Allow remote control?"
    >
      <p className={textStyles}>{`${asker} wants to control your computer.`}</p>
      <div className={switchesStyles}>
        {deviceNames(body.devices).map((device) => (
          <Switch
            checked={devices[device]}
            key={device}
            label={LABELS[device]}
            onCheckedChange={(checked) => {
              setDevices((held) => ({ ...held, [device]: checked }));
            }}
          />
        ))}
        {body.clipboard && (
          <Switch
            checked={clipboard}
            label="Share clipboard"
            onCheckedChange={setClipboard}
          />
        )}
      </div>
    </ModalDialog>
  );
};

const textStyles = css({ color: "foreground", margin: 0 });

const switchesStyles = flex({
  direction: "column",
  gap: 2,
  marginBlockStart: 3,
});
