import type { Result } from "@cprussin/option-result";
import { logger } from "@domicile-desktop/sdk/logger";
import type { Openers, SystemError } from "@domicile-desktop/sdk/system";
import { AppChooser } from "@domicile-desktop/sdk-component-library/AppChooser";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { ModalDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { PanelNote } from "@domicile-desktop/sdk-component-library/PanelNote";
import type { AppsDesktop } from "@domicile-desktop/system-apps/apps-desktop";
import { opens, pickAnyApp } from "@domicile-desktop/system-apps/opens";
import { useEffect, useState } from "react";

const log = logger("launcher");

type Props = {
  onClose: () => void;
  /** Called with the argv that opens the file with the application picked. */
  onOpen: (argv: readonly string[]) => void;
  /** The file, relative to home or absolute. */
  path: string;
  screen: string | undefined;
  domicile: AppsDesktop;
};

/**
 * Pick the application to open a file with, from those the desk offers (see
 * `domicile.apps.openers`). The one Enter opens it with starts picked. A file
 * no application opens offers every one, and says so. A file that can't be
 * read, such as a mistyped path, gets a dialog that says that.
 */
export const OpenWith = (props: Props) => (
  // Keyed on the file, since the launcher can ask about another over this one,
  // whose apps and pick are the first file's.
  <AskedOf key={props.path} {...props} />
);

const AskedOf = ({ onClose, onOpen, path, screen, domicile }: Props) => {
  const found = useOpeners(domicile, path);
  const opened = path.slice(path.lastIndexOf("/") + 1);
  // Nothing until read, since an empty list says no app opens it.
  return found?.match({
    Err: ({ message }) => (
      <ModalDialog
        closeButton={false}
        footer={<Button onClick={onClose}>Close</Button>}
        onOpenChange={onClose}
        open
        screen={screen}
        title={`Can’t open ${opened}`}
      >
        <PanelNote detail={message} tone="warning">
          It may have been moved or deleted.
        </PanelNote>
      </ModalDialog>
    ),
    Ok: ({ claimed, contentType, openers }) => (
      <AppChooser
        choices={openers.map(({ app }) => withoutSuffix(app.id))}
        contentType={contentType}
        domicile={domicile}
        filterable={!claimed}
        note={claimed ? undefined : pickAnyApp(path)}
        onCancel={onClose}
        onChoose={(id) => {
          const opener = openers.find(
            ({ app }) => withoutSuffix(app.id) === id,
          );
          if (opener === undefined) {
            throw new Error(`${id} was not offered to open ${path} with`);
          } else {
            onOpen(opener.command);
          }
        }}
        opened={opened}
        screen={screen}
      />
    ),
  });
};

/** What opens a file, and whether Enter would open it with one of them. */
type Offered = Openers & { claimed: boolean };

/** What opens `path` or why it can't be read, or `undefined` until read. */
const useOpeners = (
  domicile: AppsDesktop,
  path: string,
): Result<Offered, SystemError> | undefined => {
  const [found, setFound] = useState<
    Result<Offered, SystemError> | undefined
  >();

  useEffect(() => {
    let current = true;
    // Together, so the note and the filter come with the list.
    Promise.all([domicile.apps.openers(path), opens(domicile, path)])
      .then(([openers, opened]) => {
        if (current) {
          setFound(
            openers.andThen((read) =>
              opened.map((claimed) => ({ ...read, claimed })),
            ),
          );
        }
      })
      .catch((error: unknown) => {
        log.error("Could not find what opens the file", error);
      });
    return () => {
      current = false;
    };
  }, [domicile, path]);

  return found;
};

const withoutSuffix = (id: string): string => id.replace(/\.desktop$/, "");
