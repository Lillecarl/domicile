import type { ToastManager } from "@domicile-desktop/sdk-component-library/Toaster";
import { createToastManager } from "@domicile-desktop/sdk-component-library/Toaster";
import { useCallback, useEffect, useMemo, useState } from "react";

import type { Point } from "./boxes";
import type { Desk } from "./desk";
import { pagesOf } from "./documents";
import type { FileChooser } from "./file-chooser";
import type { PageFiles } from "./page-files";
import type { Preset } from "./presets";
import { SavedToaster, tellSaved } from "./SavedToaster";
import type { PageMaker, SavedFile, ScannerService } from "./scanner-service";
import type { Store } from "./store";
import type { Color } from "./tone-picker";
import { useArrange } from "./useArrange";
import { findShown, useKeptFocus } from "./useKeptFocus";
import { ScannersKind, useScanners } from "./useScanners";
import { useThumbnails } from "./useThumbnails";
import { WithoutScanner } from "./WithoutScanner";
import { Workspace } from "./Workspace";

type Props = {
  service: ScannerService;
  /** Works on pages while `service` scans. */
  maker: PageMaker;
  chooser: FileChooser;
  files: PageFiles;
  store: Store;
  readColor: (bytes: Uint8Array, spot: Point) => Promise<Color>;
  desk: Desk;
};

/** The Scanner app: choose a scanner, scan with it, and save the pages. */
export const App = ({
  chooser,
  desk,
  files,
  maker,
  readColor,
  service,
  store,
}: Props) => {
  const { look, open, scanners } = useScanners(service, store);
  // Asked for by the user, rather than opened as the app starts.
  const [asked, setAsked] = useState(false);
  useKeptFocus([asked ? scanners.kind : undefined], findShown);
  const lookAgain = () => {
    setAsked(true);
    look();
  };
  const [presets, setPresets] = useState(() => store.presets.read());
  const [films, setFilms] = useState(() => store.films.read());
  const [folder, setFolder] = useState(() => store.folder.read());
  const [toasts] = useState<ToastManager>(createToastManager);
  const [faxCommand, setFaxCommand] = useState(() => store.fax.read());
  const [unsaved] = useState(() => store.unsaved?.read() ?? []);
  const arrange = useArrange(unsaved);
  const { documents, unsaved: left } = arrange;
  const [button, setButton] = useState(() => store.button.read());
  const [keepsUnsaved, setKeepsUnsaved] = useState(() =>
    store.keepUnsaved.read(),
  );
  useEffect(() => {
    store.unsaved?.write(keepsUnsaved ? left : []);
  }, [left, keepsUnsaved, store]);
  useEffect(() => {
    if (store.unsaved !== undefined) {
      maker
        .tidy(pagesOf(unsaved).map(({ path }) => path))
        .catch((error: unknown) => {
          // biome-ignore lint/suspicious/noConsole: old pages take room, no more
          console.error("cannot delete old pages", error);
        });
    }
  }, [maker, store, unsaved]);
  const thumbnails = useThumbnails({
    maker,
    onFailure: useCallback((error: unknown) => {
      // biome-ignore lint/suspicious/noConsole: the page stays gray, and opening it says why
      console.error("cannot show a page", error);
    }, []),
    pages: useMemo(() => pagesOf(documents), [documents]),
  });
  const onOwnPresets = useCallback(
    (next: Preset[]) => {
      store.presets.write(next);
      setPresets(next);
    },
    [store],
  );

  /** What the pages need, whether or not a scanner is open. */
  const arranged = {
    arrange,
    chooser,
    desk,
    faxCommand,
    files,
    folder,
    keepUnsaved: {
      on: keepsUnsaved,
      onChange: (on: boolean) => {
        store.keepUnsaved.write(on);
        setKeepsUnsaved(on);
      },
    },
    maker,
    onFaxCommand: (command: string) => {
      store.fax.write(command);
      setFaxCommand(command);
    },
    onFolder: (next: string) => {
      store.folder.write(next);
      setFolder(next);
    },
    onNewScan: () => {
      thumbnails.clear();
      const pages = arrange.clear();
      maker.remove(pages).catch((error: unknown) => {
        // biome-ignore lint/suspicious/noConsole: the pages are not shown again
        console.error("cannot delete the pages discarded", error);
      });
    },
    onSaved: (saved: readonly SavedFile[]) => {
      tellSaved(toasts, saved);
    },
    thumbnails,
  };

  return (
    <>
      {scanners.kind === ScannersKind.Open ? (
        <Workspace
          {...arranged}
          button={{
            on: button,
            onChange: (on) => {
              store.button.write(on);
              setButton(on);
            },
          }}
          device={scanners.device}
          films={films}
          key={scanners.device.name}
          onFilms={(next) => {
            store.films.write(next);
            setFilms(next);
          }}
          onOtherScanner={lookAgain}
          onOwnPresets={onOwnPresets}
          opened={scanners.options}
          ownPresets={presets}
          readColor={readColor}
          service={service}
        />
      ) : (
        <WithoutScanner
          {...arranged}
          onLook={lookAgain}
          onOpen={(device) => {
            setAsked(true);
            open(device);
          }}
          scanners={scanners}
        />
      )}
      <SavedToaster
        manager={toasts}
        open={(path) => {
          desk.open(path).catch((error: unknown) => {
            // biome-ignore lint/suspicious/noConsole: said below
            console.error(`cannot open ${path}`, error);
            toasts.add({
              data: { first: path, one: false },
              title: "No app opened it",
            });
          });
        }}
      />
    </>
  );
};
