import type { PortalDialogProps } from "@domicile-desktop/manganese-portal-dialog/portal-dialog-props";
import type { Presence } from "@domicile-desktop/manganese-portal-dialog/presence";
import type {
  AppChooserBody,
  PortalAnswer,
  PortalKind,
} from "@domicile-desktop/sdk/portal";
import { PortalAnswer as Answer } from "@domicile-desktop/sdk/portal";
import { AppChooser } from "@domicile-desktop/sdk-component-library/AppChooser";
import type { AppsDesktop } from "@domicile-desktop/system-apps/apps-desktop";

/** {@link AppChooserDialog}, drawn for a {@link PortalKind.AppChooser} request. */
export const AppChooserPortalDialog = ({
  answer,
  asker,
  domicile,
  presence,
  request,
  screen,
}: PortalDialogProps<PortalKind.AppChooser>) => (
  <AppChooserDialog
    answer={answer}
    asker={asker}
    body={request.body}
    domicile={domicile}
    presence={presence}
    screen={screen}
  />
);

type Props = {
  answer: (answer: PortalAnswer) => void;
  /** Who asks, as the dialog names them. */
  asker: string;
  body: AppChooserBody;
  /** Whether it is up; see {@link Presence}. */
  presence: Presence;
  screen: string | undefined;
  /** Where the applications' desktop entries are read. */
  domicile: AppsDesktop;
};

/** The AppChooser portal's {@link AppChooser}. Dismissing it cancels. */
export const AppChooserDialog = ({
  answer,
  asker,
  body,
  presence,
  screen,
  domicile,
}: Props) => (
  <AppChooser
    address={body.filename === undefined ? body.uri : undefined}
    asker={asker}
    choices={body.choices}
    contentType={body.contentType}
    domicile={domicile}
    lastChoice={body.lastChoice}
    onCancel={() => {
      answer(Answer.Canceled());
    }}
    onChoose={(id) => {
      answer(Answer.AppChooser(id));
    }}
    opened={openedOf(body)}
    {...presence}
    screen={screen}
  />
);

/** What the dialog opens, as a phrase. */
const openedOf = ({ filename, uri }: AppChooserBody): string => {
  if (filename === undefined) {
    return uri === undefined ? "this file" : "this link";
  } else {
    return filename;
  }
};
