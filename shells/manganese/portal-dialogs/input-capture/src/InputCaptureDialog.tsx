import { deviceNames } from "@domicile-desktop/manganese-portal-dialog/device-names";
import type { PortalDialogProps } from "@domicile-desktop/manganese-portal-dialog/portal-dialog-props";
import type { Presence } from "@domicile-desktop/manganese-portal-dialog/presence";
import type {
  InputCaptureBody,
  PortalAnswer,
  PortalKind,
} from "@domicile-desktop/sdk/portal";
import { PortalAnswer as Answer } from "@domicile-desktop/sdk/portal";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { ModalDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { css } from "../styled-system/css";

const LIST = new Intl.ListFormat("en", { type: "conjunction" });

/** {@link InputCaptureDialog}, drawn for a {@link PortalKind.InputCapture} request. */
export const InputCapturePortalDialog = ({
  answer,
  asker,
  presence,
  request,
  screen,
}: PortalDialogProps<PortalKind.InputCapture>) => (
  <InputCaptureDialog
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
  body: InputCaptureBody;
  /** Whether it is up; see {@link Presence}. */
  presence: Presence;
  screen: string | undefined;
};

/** Whether an application may take input that leaves the screen. Dismissing it denies. */
export const InputCaptureDialog = ({
  answer,
  asker,
  body,
  presence,
  screen,
}: Props) => (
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
            answer(Answer.InputCapture());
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
    title="Allow input capture?"
  >
    <p className={textStyles}>
      {`${asker} wants to capture your ${LIST.format(deviceNames(body.devices))} when the pointer leaves the screen.`}
    </p>
  </ModalDialog>
);

const textStyles = css({ color: "foreground", margin: 0 });
