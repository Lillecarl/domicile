import type { Openers } from "@domicile-desktop/sdk/system";
import { AppChooser } from "@domicile-desktop/sdk-component-library/AppChooser";
import type { AppsDesktop } from "@domicile-desktop/system-apps/apps-desktop";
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
 * `domicile.apps.openers`). The one Enter opens it with starts picked.
 */
export const OpenWith = ({
  onClose,
  onOpen,
  path,
  screen,
  domicile,
}: Props) => {
  const found = useOpeners(domicile, path);
  const offered = found?.openers ?? [];
  return (
    <AppChooser
      choices={offered.map(({ app }) => withoutSuffix(app.id))}
      contentType={found?.contentType}
      domicile={domicile}
      onCancel={onClose}
      onChoose={(id) => {
        const opener = offered.find(({ app }) => withoutSuffix(app.id) === id);
        if (opener === undefined) {
          throw new Error(`${id} was not offered to open ${path} with`);
        } else {
          onOpen(opener.command);
        }
      }}
      opened={path.slice(path.lastIndexOf("/") + 1)}
      screen={screen}
    />
  );
};

/** What opens `path`, or `undefined` until read. */
const useOpeners = (
  domicile: AppsDesktop,
  path: string,
): Openers | undefined => {
  const [found, setFound] = useState<Openers | undefined>();

  useEffect(() => {
    let current = true;
    domicile.apps
      .openers(path)
      .then((result) => {
        result.match({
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
