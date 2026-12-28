import { Button as BaseButton } from "@base-ui/react/button";
import { shortcutKey } from "@domicile-desktop/sdk/shortcut-key";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import type { Point } from "@domicile-desktop/sdk-component-library/ContextMenu";
import { ContextMenu } from "@domicile-desktop/sdk-component-library/ContextMenu";
import { IconButton } from "@domicile-desktop/sdk-component-library/IconButton";
import { Loading } from "@domicile-desktop/sdk-component-library/Loading";
import { Menu } from "@domicile-desktop/sdk-component-library/Menu";
import { ModalDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/dist/ssr/ArrowClockwise";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react/dist/ssr/ArrowCounterClockwise";
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/ssr/ArrowLeft";
import { ArrowUUpLeftIcon } from "@phosphor-icons/react/dist/ssr/ArrowUUpLeft";
import { ArrowUUpRightIcon } from "@phosphor-icons/react/dist/ssr/ArrowUUpRight";
import { DotsThreeIcon } from "@phosphor-icons/react/dist/ssr/DotsThree";
import { PlusIcon } from "@phosphor-icons/react/dist/ssr/Plus";
import type { DragEvent, MouseEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { css } from "../styled-system/css";
import { flex, grid } from "../styled-system/patterns";
import { CropView } from "./CropView";
import { DocumentCard } from "./DocumentCard";
import type { Desk } from "./desk";
import type { Page } from "./documents";
import {
  Every,
  everyOther,
  pagesOf,
  withJoined,
  withJoinedAbove,
  withMoved,
  withName,
  withNewDocument,
  withoutDocument,
  withSplitEvery,
} from "./documents";
import { FailureNotice } from "./FailureNotice";
import { FaxDialog } from "./FaxDialog";
import type { FileChooser } from "./file-chooser";
import type { PlannedFile } from "./file-names";
import { documentNames, isOneFile, plannedFiles, What } from "./file-names";
import { Inspector } from "./Inspector";
import { Section } from "./option-row";
import { PageTile } from "./PageTile";
import { PageView } from "./PageView";
import { PrintPages } from "./PrintPages";
import type { PageFiles } from "./page-files";
import { plural } from "./plural";
import { SavePanel } from "./SavePanel";
import { ShareMenu } from "./ShareMenu";
import type { KeepUnsaved } from "./save-options";
import { saveRows } from "./save-options";
import type { PageMaker, SavedFile } from "./scanner-service";
import type { Settings } from "./settings";
import type { Failure } from "./trouble";
import { failureOf } from "./trouble";
import { isBusyElsewhere, undoStep } from "./undo-keys";
import type { Arrange } from "./useArrange";
import { findHeading, useKeptFocus } from "./useKeptFocus";
import { usePageActions } from "./usePageActions";
import { usePrepared } from "./usePrepared";
import { nameOf, useSaving } from "./useSaving";
import { useSharing } from "./useSharing";
import type { Thumbnails } from "./useThumbnails";

type Props = {
  arrange: Arrange;
  files: PageFiles;
  thumbnails: Thumbnails;
  maker: PageMaker;
  chooser: FileChooser;
  settings: Settings;
  onSettings: (settings: Partial<Settings>) => void;
  keepUnsaved: KeepUnsaved;
  folder: string | undefined;
  onFolder: (folder: string) => void;
  desk: Desk;
  /** The command faxes were last sent with. */
  faxCommand: string;
  onFaxCommand: (command: string) => void;
  /** Whether a page is being scanned. */
  scanning: boolean;
  /** What went wrong with the scanner, and how the user puts it away. */
  failure: Failure | undefined;
  onDismiss: () => void;
  /** Scans another page, or `undefined` with no scanner open. */
  onScanMore: (() => void) | undefined;
  /** Goes back to the scanner's settings. */
  onBack: () => void;
  /** Lets every page go and goes back. */
  onNewScan: () => void;
  onSaved: (files: readonly SavedFile[]) => void;
};

/** What of the view is shown in place of the documents. */
enum OpenKind {
  None,
  Page,
  Crop,
}

const Open = {
  /** Shows the page `id`, for a crop of each of `ids`. */
  Crop: (id: string, ids: ReadonlySet<string>) => ({
    id,
    ids,
    kind: OpenKind.Crop as const,
  }),
  None: () => ({ kind: OpenKind.None as const }),
  Page: (id: string) => ({
    id,
    ids: new Set([id]),
    kind: OpenKind.Page as const,
  }),
};

type Open = ReturnType<(typeof Open)[keyof typeof Open]>;

/** Where what is dragged would land. */
type Landing = { document: string | undefined; before: string | undefined };

/** The documents scanned: put in order, turned, split, joined and saved. */
export const ArrangeView = ({
  arrange,
  chooser,
  desk,
  failure: scanFailure,
  faxCommand,
  files,
  folder,
  keepUnsaved,
  maker,
  onBack,
  onDismiss,
  onFaxCommand,
  onFolder,
  onNewScan,
  onSaved,
  onScanMore,
  onSettings,
  scanning,
  settings,
  thumbnails,
}: Props) => {
  const { change, documents, pick, picked } = arrange;
  const { save } = settings;
  const [ownFailure, setFailure] = useState<Failure>();
  const failure = ownFailure ?? scanFailure;
  const [open, setOpen] = useState<Open>(Open.None);
  const [large, setLarge] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [menu, setMenu] = useState<{ at: Point; id: string }>();
  const [dragging, setDragging] = useState(false);
  const [landing, setLanding] = useState<Landing>();
  const [faxing, setFaxing] = useState(false);
  /** The pages on their way to a printer. */
  const [printing, setPrinting] = useState<readonly Page[]>();

  const fail = useCallback((error: unknown, doing: string) => {
    setFailure(failureOf(error, doing, "Try again."));
  }, []);
  const pages = useMemo(() => pagesOf(documents), [documents]);
  const openPage =
    open.kind === OpenKind.None
      ? undefined
      : pages.find(({ id }) => id === open.id);
  // What is picked can change while a page is open, unseen.
  const acted =
    open.kind === OpenKind.None || openPage === undefined ? picked : open.ids;
  const prepared = usePrepared({
    maker,
    onFailure: useCallback(
      (error: unknown) => {
        fail(error, "Can't get the pages ready to save");
      },
      [fail],
    ),
    pages,
    save,
  });
  const actions = usePageActions({
    arrange,
    chooser,
    deep: settings.deep,
    fail,
    maker,
    on: acted,
  });
  const saving = useSaving({
    chooser,
    fail,
    folder,
    maker,
    onFolder,
    onSaved: (saved, plan) => {
      arrange.markSaved(plan);
      onSaved(saved);
    },
    runAfter: desk.run,
    save,
  });
  const sharing = useSharing({ desk, fail, files, maker, save });

  const whole = isOneFile(save);
  const noun = whole ? "page" : "picture";
  const naming = {
    firstLine: (page: Page) => prepared.of(page)?.firstLine,
    now: new Date(),
    save,
  };
  const names = documentNames(documents, naming);
  const planFor = (what: What): PlannedFile[] =>
    plannedFiles(documents, what, naming);
  const start = (what: What) => {
    setFailure(undefined);
    saving.start(planFor(what));
  };
  const savePicked = () => {
    start(What.Pages(picked));
  };
  // What is picked goes to a printer or a mail, or else everything.
  const sent = picked.size > 0 ? What.Pages(picked) : What.Everything();
  const sentPages =
    picked.size > 0 ? pages.filter(({ id }) => picked.has(id)) : pages;
  const [onlyPage] = sentPages;
  const share = (send: (plan: PlannedFile[]) => void) => () => {
    setFailure(undefined);
    send(planFor(sent));
  };
  const unsaved = documents.filter(({ id }) => !arrange.isSaved(id));

  const inPlace = `${noun === "page" ? "Page" : "Picture"} ${String(pages.findIndex(({ id }) => id === openPage?.id) + 1)} of ${String(pages.length)}`;
  const close = () => {
    setOpen(Open.None());
  };

  const view = useRef<HTMLDivElement>(null);
  /** Where the page that last had focus is among all pages. */
  const place = useRef(0);
  useKeptFocus([open, documents], () => {
    const tiles = view.current?.querySelectorAll<HTMLElement>("[data-page]");
    return tiles?.[Math.min(place.current, tiles.length - 1)] ?? findHeading();
  });

  // Every page gone, there is nothing here to do.
  const isEmpty = pages.length === 0;
  useEffect(() => {
    if (isEmpty && !scanning) {
      onBack();
    }
  }, [isEmpty, onBack, scanning]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const action = keyAction(event, {
        ...arrange,
        acted,
        close,
        isOpen: openPage !== undefined,
        pages,
        // Delete would take away the page being cropped.
        remove: open.kind === OpenKind.Crop ? undefined : actions.remove,
      });
      if (
        action !== undefined &&
        !event.defaultPrevented &&
        !isBusyElsewhere()
      ) {
        event.preventDefault();
        action();
      }
    };
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("keydown", onKey);
    };
  });

  const press = (event: MouseEvent, id: string) => {
    if (event.shiftKey) {
      arrange.pickTo(id);
    } else if (event.ctrlKey || event.metaKey) {
      arrange.togglePicked(id);
    } else {
      pick([id]);
    }
  };

  const hover = (event: DragEvent, over: Landing) => {
    if (dragging) {
      event.preventDefault();
      event.stopPropagation();
      if (
        landing === undefined ||
        landing.before !== over.before ||
        landing.document !== over.document
      ) {
        setLanding(over);
      }
    }
  };
  const drop = (event: DragEvent, { before, document }: Landing) => {
    if (dragging) {
      event.preventDefault();
      event.stopPropagation();
      endDrag();
      change((all, newId) =>
        document === undefined
          ? withNewDocument(all, picked, newId)
          : withMoved(all, picked, document, before),
      );
    }
  };
  /** Lands nowhere, once what is dragged is over no document or box. */
  const hoverNothing = () => {
    setLanding(undefined);
  };
  const endDrag = () => {
    setDragging(false);
    setLanding(undefined);
  };

  const more = (
    <Menu
      trigger={
        <IconButton label="More">
          <DotsThreeIcon size={20} weight="bold" />
        </IconButton>
      }
    >
      <Menu.Item disabled={actions.adding} onClick={actions.addFiles}>
        Add files…
      </Menu.Item>
      <Menu.Item onClick={actions.addBlank}>Add a blank {noun}</Menu.Item>
      <Menu.Separator />
      <Menu.Item
        onClick={() => {
          pick(pages.map(({ id }) => id));
        }}
      >
        Select everything
      </Menu.Item>
      <Menu.Item
        onClick={() => {
          pick(everyOther(documents, Every.Odd));
        }}
      >
        Select odd {noun}s
      </Menu.Item>
      <Menu.Item
        onClick={() => {
          pick(everyOther(documents, Every.Even));
        }}
      >
        Select even {noun}s
      </Menu.Item>
      <Menu.Separator />
      {whole && (
        <>
          {[1, 2].map((count) => (
            <Menu.Item
              key={count}
              onClick={() => {
                change((all, newId) => withSplitEvery(all, count, newId));
              }}
            >
              One document per {count === 1 ? "page" : `${String(count)} pages`}
            </Menu.Item>
          ))}
          <Menu.Item
            disabled={documents.length < 2}
            onClick={() => {
              change(withJoined);
            }}
          >
            Join into one document
          </Menu.Item>
        </>
      )}
      <Menu.Item onClick={actions.reverse}>Reverse the order</Menu.Item>
      <Menu.Separator />
      <Menu.CheckboxItem checked={large} onCheckedChange={setLarge}>
        Large {noun}s
      </Menu.CheckboxItem>
    </Menu>
  );

  const documentCards = documents.map((document, index) => (
    <DocumentCard
      actions={
        whole
          ? {
              onJoin:
                index === 0
                  ? undefined
                  : () => {
                      change((all) => withJoinedAbove(all, document.id));
                    },
              onPickAll: () => {
                pick(document.pages.map(({ id }) => id));
              },
              onRemove: () => {
                change((all) => withoutDocument(all, document.id));
              },
              onSave: () => {
                start(What.Document(document.id));
              },
            }
          : undefined
      }
      count={plural(document.pages.length, noun)}
      isTarget={
        landing?.document === document.id && landing.before === undefined
      }
      key={document.id}
      large={large}
      name={names.get(document.id) ?? ""}
      onDragOver={(event) => {
        hover(event, { before: undefined, document: document.id });
      }}
      onDrop={(event) => {
        drop(event, { before: undefined, document: document.id });
      }}
      onName={(name) => {
        change((all) => withName(all, document.id, name));
      }}
      saved={arrange.isSaved(document.id)}
    >
      {document.pages.map((page, at) => (
        <PageTile
          files={files}
          isTarget={landing?.before === page.id}
          key={page.id}
          noun={noun}
          number={at + 1}
          onDragEnd={endDrag}
          onDragOver={(event) => {
            hover(event, { before: page.id, document: document.id });
          }}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", "");
            if (!picked.has(page.id)) {
              pick([page.id]);
            }
            // Later, as Chromium ends a drag whose page changes as it starts.
            setTimeout(() => {
              setDragging(true);
            });
          }}
          onDrop={(event) => {
            drop(event, { before: page.id, document: document.id });
          }}
          onFocus={() => {
            place.current = pages.indexOf(page);
          }}
          onMenu={(at) => {
            if (!picked.has(page.id)) {
              pick([page.id]);
            }
            setMenu({ at, id: page.id });
          }}
          onOpen={() => {
            pick([page.id]);
            setOpen(Open.Page(page.id));
          }}
          onPick={(event) => {
            press(event, page.id);
          }}
          onSplit={
            whole && at > 0
              ? () => {
                  actions.splitAt(page.id);
                }
              : undefined
          }
          page={page}
          picked={picked.has(page.id)}
          thumbnail={thumbnails.of(page.path)}
        />
      ))}
      {index === documents.length - 1 && (
        <BaseButton
          className={addStyles}
          disabled={scanning || actions.adding || onScanMore === undefined}
          focusableWhenDisabled
          onClick={onScanMore}
          type="button"
        >
          {scanning || actions.adding ? (
            <Loading>{scanning ? "Scanning…" : "Adding…"}</Loading>
          ) : (
            <>
              <PlusIcon size={24} />
              Scan another {noun}
            </>
          )}
        </BaseButton>
      )}
    </DocumentCard>
  ));

  const body = () => {
    if (openPage === undefined) {
      return (
        <>
          {documentCards}
          {whole && dragging && (
            // biome-ignore lint/a11y/noNoninteractiveElementInteractions: the menus make a document without a drag
            // biome-ignore lint/a11y/noStaticElementInteractions: the menus make a document without a drag
            <div
              className={dropStyles}
              data-target={
                landing !== undefined && landing.document === undefined
                  ? ""
                  : undefined
              }
              onDragOver={(event) => {
                hover(event, { before: undefined, document: undefined });
              }}
              onDrop={(event) => {
                drop(event, { before: undefined, document: undefined });
              }}
            >
              Drop here for a new document
            </div>
          )}
        </>
      );
    } else if (open.kind === OpenKind.Crop) {
      return (
        <CropView
          count={acted.size}
          files={files}
          key={openPage.id}
          maker={maker}
          onCancel={close}
          onCrop={(part) => {
            close();
            actions.crop(part);
          }}
          onFailure={(error) => {
            fail(error, "Can't show the page");
          }}
          page={openPage}
          units={settings.units}
        />
      );
    } else {
      return (
        <PageView
          files={files}
          maker={maker}
          onBack={close}
          onCrop={() => {
            setOpen(Open.Crop(openPage.id, acted));
          }}
          onFailure={(error) => {
            fail(error, "Can't show the page");
          }}
          onRemove={() => {
            close();
            actions.remove();
          }}
          onTurn={actions.turn}
          page={openPage}
          place={inPlace}
        />
      );
    }
  };

  const cropPicked = () => {
    const first = pages.find(({ id }) => picked.has(id));
    if (first !== undefined) {
      setOpen(Open.Crop(first.id, picked));
    }
  };

  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: only watches a drag leave its targets
    // biome-ignore lint/a11y/noStaticElementInteractions: only watches a drag leave its targets
    <div
      className={layoutStyles}
      onDragLeave={({ relatedTarget }) => {
        // Out of the window.
        if (relatedTarget === null) {
          hoverNothing();
        }
      }}
      onDragOver={hoverNothing}
      ref={view}
    >
      <div className={leftStyles}>
        <header className={headStyles}>
          <IconButton label="Scan settings" onClick={onBack}>
            <ArrowLeftIcon size={16} />
          </IconButton>
          <h1 className={titleStyles} tabIndex={-1}>
            Arrange {noun}s
          </h1>
          <Button
            disabled={scanning}
            onClick={() => {
              if (unsaved.length === 0) {
                onNewScan();
              } else {
                setLeaving(true);
              }
            }}
            size="sm"
            variant="outline"
          >
            New scan
          </Button>
          <IconButton
            disabled={arrange.undo === undefined}
            focusableWhenDisabled
            label="Undo"
            onClick={arrange.undo}
          >
            <ArrowUUpLeftIcon size={16} />
          </IconButton>
          <IconButton
            disabled={arrange.redo === undefined}
            focusableWhenDisabled
            label="Redo"
            onClick={arrange.redo}
          >
            <ArrowUUpRightIcon size={16} />
          </IconButton>
          {more}
        </header>
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape does it too */}
        {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: Escape does it too */}
        <main
          className={mainStyles}
          onClick={(event) => {
            if (
              event.target === event.currentTarget &&
              openPage === undefined
            ) {
              pick([]);
            }
          }}
        >
          {failure !== undefined && (
            <FailureNotice
              failure={failure}
              onDismiss={() => {
                setFailure(undefined);
                onDismiss();
                prepared.retry();
              }}
            />
          )}
          {body()}
        </main>
        {picked.size > 0 && openPage === undefined && (
          <div
            aria-label={`Selected ${noun}s`}
            className={barStyles}
            role="toolbar"
          >
            <span className={pickedStyles}>
              {plural(picked.size, noun)} selected
            </span>
            <IconButton
              label="Turn left"
              onClick={() => {
                actions.turn(-1);
              }}
            >
              <ArrowCounterClockwiseIcon size={16} />
            </IconButton>
            <IconButton
              label="Turn right"
              onClick={() => {
                actions.turn(1);
              }}
            >
              <ArrowClockwiseIcon size={16} />
            </IconButton>
            {whole && (
              <Button onClick={actions.separate} size="sm" variant="ghost">
                New document
              </Button>
            )}
            <Button onClick={savePicked} size="sm" variant="ghost">
              Save only these
            </Button>
            <Button onClick={actions.remove} size="sm" variant="dangerGhost">
              Remove
            </Button>
            <Menu
              trigger={
                <IconButton label={`More for these ${noun}s`}>
                  <DotsThreeIcon size={20} weight="bold" />
                </IconButton>
              }
            >
              <Menu.Item onClick={actions.duplicate}>Duplicate</Menu.Item>
              <Menu.Item onClick={cropPicked}>Crop…</Menu.Item>
              <Menu.Item onClick={actions.halve}>
                Split each {noun} in half
              </Menu.Item>
              <Menu.Item onClick={actions.reverse}>
                Reverse their order
              </Menu.Item>
            </Menu>
          </div>
        )}
      </div>
      <aside aria-label="Save settings" className={asideStyles}>
        <Inspector
          rows={saveRows(
            save,
            (next) => {
              onSettings({ save: { ...save, ...next } });
            },
            keepUnsaved,
          )}
          sections={[Section.Save]}
        />
        <SavePanel
          busy={saving.busy}
          disabled={scanning || isEmpty || saving.busy}
          files={planFor(What.Everything()).length}
          noun={noun}
          onSave={() => {
            start(What.Everything());
          }}
          pages={pages}
          prepared={prepared}
          save={save}
        >
          <ShareMenu
            busy={sharing.busy || printing !== undefined}
            disabled={scanning || isEmpty}
            onCopyPicture={
              sentPages.length === 1 && onlyPage !== undefined
                ? () => {
                    sharing.copyPicture(onlyPage);
                  }
                : undefined
            }
            onCopyText={() => {
              sharing.copyText(sentPages);
            }}
            onEmail={share(sharing.email)}
            onFax={() => {
              setFaxing(true);
            }}
            onOpen={share(sharing.open)}
            onPrint={() => {
              setPrinting(sentPages);
            }}
          />
        </SavePanel>
      </aside>
      <FaxDialog
        command={faxCommand}
        onClose={() => {
          setFaxing(false);
        }}
        onSend={(fax) => {
          setFaxing(false);
          onFaxCommand(fax.command);
          sharing.fax(planFor(sent), fax);
        }}
        open={faxing}
      />
      {printing !== undefined && (
        <PrintPages
          files={files}
          maker={maker}
          onDone={() => {
            setPrinting(undefined);
          }}
          onFailure={(error) => {
            setPrinting(undefined);
            fail(error, "Can't print");
          }}
          pages={printing}
          print={desk.print}
        />
      )}
      <ModalDialog
        footer={
          <>
            <ModalDialog.CloseButton variant="ghost">
              Keep these pages
            </ModalDialog.CloseButton>
            <Button
              onClick={() => {
                setLeaving(false);
                onNewScan();
              }}
              variant="danger"
            >
              Discard them
            </Button>
          </>
        }
        onOpenChange={setLeaving}
        open={leaving}
        title="Start a new scan?"
      >
        {unsaved.length === 1
          ? "One document isn't saved yet."
          : `${String(unsaved.length)} documents aren't saved yet.`}
      </ModalDialog>
      <ModalDialog
        footer={
          <>
            <ModalDialog.CloseButton variant="ghost">
              Cancel
            </ModalDialog.CloseButton>
            <Button onClick={saving.taken?.keepBoth} variant="outline">
              Keep both
            </Button>
            <Button onClick={saving.taken?.replace} variant="danger">
              Replace
            </Button>
          </>
        }
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            saving.taken?.cancel();
          }
        }}
        open={saving.taken !== undefined}
        title="Replace files?"
      >
        {takenText(saving.taken?.paths ?? [])}
      </ModalDialog>
      {menu !== undefined && (
        <ContextMenu
          at={menu.at}
          label={`Actions for ${plural(picked.size, noun)}`}
          onOpenChange={(isOpen) => {
            if (!isOpen) {
              setMenu(undefined);
            }
          }}
          open
        >
          {picked.size === 1 && (
            <>
              <ContextMenu.Item
                onClick={() => {
                  setOpen(Open.Page(menu.id));
                }}
              >
                Open
              </ContextMenu.Item>
              <ContextMenu.Separator />
            </>
          )}
          <ContextMenu.Item
            onClick={() => {
              actions.turn(-1);
            }}
          >
            Turn left
          </ContextMenu.Item>
          <ContextMenu.Item
            onClick={() => {
              actions.turn(1);
            }}
          >
            Turn right
          </ContextMenu.Item>
          <ContextMenu.Item onClick={cropPicked}>Crop…</ContextMenu.Item>
          <ContextMenu.Item onClick={actions.halve}>
            Split in half
          </ContextMenu.Item>
          <ContextMenu.Item onClick={actions.duplicate}>
            Duplicate
          </ContextMenu.Item>
          <ContextMenu.Separator />
          {whole && (
            <ContextMenu.Item onClick={actions.separate}>
              Move to a new document
            </ContextMenu.Item>
          )}
          {whole && picked.size === 1 && (
            <ContextMenu.Item
              disabled={documents.some(
                (document) => document.pages[0]?.id === menu.id,
              )}
              onClick={() => {
                actions.splitAt(menu.id);
              }}
            >
              Start a new document here
            </ContextMenu.Item>
          )}
          <ContextMenu.Item onClick={savePicked}>
            {picked.size === 1
              ? `Save only this ${noun}`
              : `Save only these ${noun}s`}
          </ContextMenu.Item>
          <ContextMenu.Separator />
          <ContextMenu.Item onClick={actions.remove}>Remove</ContextMenu.Item>
        </ContextMenu>
      )}
    </div>
  );
};

/** Which files are there already, in a sentence. */
const takenText = (paths: readonly string[]): string => {
  const [first = ""] = paths;
  return paths.length === 1
    ? `“${nameOf(first)}” is there already.`
    : `${String(paths.length)} of these files are there already.`;
};

type Keyed = Pick<Arrange, "pick" | "redo" | "undo"> & {
  /** The pages acted on: those picked, or the one open. */
  acted: ReadonlySet<string>;
  isOpen: boolean;
  close: () => void;
  pages: readonly Page[];
  remove: (() => void) | undefined;
};

/** What a key does, if anything. */
const keyAction = (
  event: KeyboardEvent,
  { acted, close, isOpen, pages, pick, remove, ...arrange }: Keyed,
): (() => void) | undefined => {
  const { code, ctrlKey, key, metaKey, shiftKey } = event;
  const held = ctrlKey || metaKey;
  switch (shortcutKey({ code, key }).toLowerCase()) {
    case "delete": {
      return acted.size > 0 && remove !== undefined
        ? () => {
            close();
            remove();
          }
        : undefined;
    }
    case "a": {
      return held
        ? () => {
            if (!isOpen) {
              pick(pages.map(({ id }) => id));
            }
          }
        : undefined;
    }
    case "z": {
      return undoStep({ code, ctrlKey, key, metaKey, shiftKey }, arrange);
    }
    case "escape": {
      return () => {
        close();
        pick([]);
      };
    }
    default: {
      return undefined;
    }
  }
};

/** Too narrow for the settings beside the pages. */
const NARROW = "@media (max-width: 54rem)";

const layoutStyles = grid({
  [NARROW]: {
    blockSize: "auto",
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "auto",
    minBlockSize: "100%",
  },
  backgroundColor: "page",
  blockSize: "100%",
  color: "foreground",
  gap: 0,
  gridTemplateColumns: "minmax(0, 1fr) {spacing.80}",
  gridTemplateRows: "minmax(0, 1fr)",
});

const leftStyles = flex({
  direction: "column",
  minBlockSize: 0,
  minInlineSize: 0,
});

const headStyles = flex({
  align: "center",
  borderBlockEnd: "1px solid {colors.divider}",
  flexShrink: 0,
  gap: 1,
  paddingBlock: 3,
  paddingInline: 4,
});

const titleStyles = css({
  flexGrow: 1,
  fontSize: "xl",
  fontWeight: "semibold",
  letterSpacing: "tight",
  margin: 0,
  minInlineSize: 0,
  outline: "none",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const mainStyles = flex({
  [NARROW]: { flex: "none", minBlockSize: 120 },
  direction: "column",
  flex: "1 1 0",
  gap: 4,
  minBlockSize: 0,
  overflowY: "auto",
  padding: 4,
});

const addStyles = css({
  _disabled: { cursor: "default" },
  _focusVisible: { outline: "{spacing.0.5} solid {colors.accent}" },
  _hoverEnabled: { backgroundColor: "fillHover", color: "foreground" },
  alignSelf: "start",
  aspectRatio: "0.82",
  backgroundColor: "fillSubtle",
  borderRadius: "lg",
  borderStyle: "none",
  color: "muted",
  cursor: "pointer",
  display: "grid",
  font: "inherit",
  fontSize: "ui",
  gap: 2,
  justifyItems: "center",
  padding: 2,
  placeContent: "center",
});

const dropStyles = grid({
  "&[data-target]": {
    backgroundColor: "accentTint",
    borderColor: "accent",
    color: "foreground",
  },
  backgroundColor: "raised",
  border: "1px solid {colors.border}",
  borderRadius: "xl",
  boxShadow: "lifted",
  flexShrink: 0,
  fontSize: "ui",
  insetBlockEnd: 0,
  minBlockSize: 14,
  placeItems: "center",
  position: "sticky",
  zIndex: 1,
});

const barStyles = flex({
  [NARROW]: { insetBlockEnd: 3, position: "sticky", zIndex: 1 },
  align: "center",
  backgroundColor:
    "color-mix(in oklab, {colors.accent} 18%, {colors.background})",
  borderRadius: "xl",
  flexShrink: 0,
  gap: 1,
  margin: 4,
  marginBlockStart: 0,
  padding: 2,
  paddingInlineStart: 4,
  wrap: "wrap",
});

const pickedStyles = css({
  flexGrow: 1,
  fontSize: "sm",
  fontVariantNumeric: "tabular-nums",
  fontWeight: "medium",
});

const asideStyles = flex({
  [NARROW]: { borderInlineStart: "none" },
  borderInlineStart: "1px solid {colors.divider}",
  direction: "column",
  minBlockSize: 0,
});
