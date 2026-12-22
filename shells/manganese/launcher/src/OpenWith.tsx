import type { Openers } from "@domicile-desktop/sdk/system";
import { AppChooser } from "@domicile-desktop/sdk-component-library/AppChooser";
import type { AppsDesktop } from "@domicile-desktop/system-apps/apps-desktop";
import { opens, pickAnyApp } from "@domicile-desktop/system-apps/opens";
import { useEffect, useState } from "react";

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
 * no application opens offers every one, and says so.
 */
export const OpenWith = ({
  onClose,
  onOpen,
  path,
  screen,
  domicile,
}: Props) => {
  const found = useOpeners(domicile, path);
  // Nothing until read, since an empty list says no app opens it.
  return (
    found !== undefined && (
      <AppChooser
        choices={found.openers.map(({ app }) => withoutSuffix(app.id))}
        contentType={found.contentType}
        domicile={domicile}
        filterable={!found.claimed}
        note={found.claimed ? undefined : pickAnyApp(path)}
        onCancel={onClose}
        onChoose={(id) => {
          const opener = found.openers.find(
            ({ app }) => withoutSuffix(app.id) === id,
          );
          if (opener === undefined) {
            throw new Error(`${id} was not offered to open ${path} with`);
          } else {
            onOpen(opener.command);
          }
        }}
        opened={path.slice(path.lastIndexOf("/") + 1)}
        screen={screen}
      />
    )
  );
};

/** What opens a file, and whether Enter would open it with one of them. */
type Offered = Openers & { claimed: boolean };

/** What opens `path`, or `undefined` until read. */
const useOpeners = (
  domicile: AppsDesktop,
  path: string,
): Offered | undefined => {
  const [found, setFound] = useState<Offered | undefined>();

  useEffect(() => {
    let current = true;
    // Together, so the note and the filter come with the list.
    Promise.all([domicile.apps.openers(path), opens(domicile, path)])
      .then(([openers, opened]) => {
        const both = openers.andThen((read) =>
          opened.map((claimed) => ({ ...read, claimed })),
        );
        both.match({
          Err: (error) => {
            throw new Error(
              `could not find what opens ${path}: ${error.message}`,
            );
          },
          Ok: (read) => {
            if (current) {
              setFound(read);
            }
          },
        });
      })
      .catch((error: unknown) => {
        // biome-ignore lint/suspicious/noConsole: reports why the dialog lists nothing
        console.error("Could not find what opens the file", error);
      });
    return () => {
      current = false;
    };
  }, [domicile, path]);

  return found;
};

const withoutSuffix = (id: string): string => id.replace(/\.desktop$/, "");
