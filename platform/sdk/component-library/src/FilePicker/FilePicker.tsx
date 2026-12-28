import { logger } from "@domicile-desktop/sdk/logger";
import type { SystemError } from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";
import { ArrowBendLeftUpIcon } from "@phosphor-icons/react/dist/ssr/ArrowBendLeftUp";
import { CaretRightIcon } from "@phosphor-icons/react/dist/ssr/CaretRight";
import { CheckIcon } from "@phosphor-icons/react/dist/ssr/Check";
import { DesktopIcon } from "@phosphor-icons/react/dist/ssr/Desktop";
import { DownloadSimpleIcon } from "@phosphor-icons/react/dist/ssr/DownloadSimple";
import { EyeIcon } from "@phosphor-icons/react/dist/ssr/Eye";
import { EyeSlashIcon } from "@phosphor-icons/react/dist/ssr/EyeSlash";
import { FileIcon } from "@phosphor-icons/react/dist/ssr/File";
import { FileArrowUpIcon } from "@phosphor-icons/react/dist/ssr/FileArrowUp";
import { FileAudioIcon } from "@phosphor-icons/react/dist/ssr/FileAudio";
import { FileCodeIcon } from "@phosphor-icons/react/dist/ssr/FileCode";
import { FileDashedIcon } from "@phosphor-icons/react/dist/ssr/FileDashed";
import { FileImageIcon } from "@phosphor-icons/react/dist/ssr/FileImage";
import { FilePdfIcon } from "@phosphor-icons/react/dist/ssr/FilePdf";
import { FilesIcon } from "@phosphor-icons/react/dist/ssr/Files";
import { FileTextIcon } from "@phosphor-icons/react/dist/ssr/FileText";
import { FileVideoIcon } from "@phosphor-icons/react/dist/ssr/FileVideo";
import { FileZipIcon } from "@phosphor-icons/react/dist/ssr/FileZip";
import { FilmStripIcon } from "@phosphor-icons/react/dist/ssr/FilmStrip";
import { FloppyDiskIcon } from "@phosphor-icons/react/dist/ssr/FloppyDisk";
import { FolderIcon } from "@phosphor-icons/react/dist/ssr/Folder";
import { FolderOpenIcon } from "@phosphor-icons/react/dist/ssr/FolderOpen";
import { FolderPlusIcon } from "@phosphor-icons/react/dist/ssr/FolderPlus";
import { HardDrivesIcon } from "@phosphor-icons/react/dist/ssr/HardDrives";
import { HouseIcon } from "@phosphor-icons/react/dist/ssr/House";
import { ImageIcon } from "@phosphor-icons/react/dist/ssr/Image";
import { LockIcon } from "@phosphor-icons/react/dist/ssr/Lock";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/ssr/MagnifyingGlass";
import { MusicNotesIcon } from "@phosphor-icons/react/dist/ssr/MusicNotes";
import { UsersIcon } from "@phosphor-icons/react/dist/ssr/Users";
import { WarningIcon } from "@phosphor-icons/react/dist/ssr/Warning";
import type { FocusEvent, KeyboardEvent, ReactNode, Ref } from "react";
import { useId, useMemo, useRef, useState } from "react";

import { css } from "../../styled-system/css";
import { flex, grid, hstack, vstack } from "../../styled-system/patterns";
import { focusOnAttach } from "../_control/focusOnAttach";
import { useStableRef } from "../_control/useStableRef";
import { Button } from "../Button/Button";
import { caseFolded } from "../case-folded";
import { Input } from "../Input/Input";
import { ListFilter } from "../ListFilter/ListFilter";
import { highlightIn, keepInView, steppedTo } from "../list-walk";
import { resultId } from "../ResultList/ResultList";
import { Select } from "../Select/Select";
import { Clash, clashOf } from "./clash";
import { FileKind, fileKindOf, kindLabel } from "./file-kind";
import type { FileRequest } from "./file-request";
import { ChooserMode } from "./file-request";
import { onScreen } from "./on-screen";
import { pathIn } from "./path-in";
import type { Row } from "./rows";
import { RowKind, rowsIn } from "./rows";
import { stemEnd } from "./stem";
import { ListingState, useListing } from "./useListing";
import type { UserPlace } from "./user-folders";
import { UserFolder } from "./user-folders";
import { useScrolledPage } from "./useScrolledPage";
import { useUserFolders } from "./useUserFolders";
import { crumbsOf, parentOf, shownPath, walked } from "./walk-path";
import "../stylesheet";

const log = logger("file-picker");

/** The filter box's accessible name. */
const PROMPT = "Filter or go to a path";

/** The icon size for buttons and the filter box. */
const ICON_SIZE = 16;

/**
 * The icon size for list rows: larger than {@link ICON_SIZE} since the glyph
 * has no tile frame, but fits the same tile so rows match the launcher's.
 */
const ROW_ICON_SIZE = 20;

/** The icon size for empty-state placeholders. */
const PLACEHOLDER_ICON_SIZE = 40;

/** Each user folder's sidebar icon. */
const USER_FOLDER_GLYPHS: Record<UserFolder, typeof FolderIcon> = {
  [UserFolder.Desktop]: DesktopIcon,
  [UserFolder.Documents]: FileTextIcon,
  [UserFolder.Downloads]: DownloadSimpleIcon,
  [UserFolder.Music]: MusicNotesIcon,
  [UserFolder.Pictures]: ImageIcon,
  [UserFolder.Public]: UsersIcon,
  [UserFolder.Templates]: FileDashedIcon,
  [UserFolder.Videos]: FilmStripIcon,
};

type Props = {
  /**
   * The box that has the keyboard: the filter, or the name when saving. The
   * caller focuses it while the picker is open.
   */
  ref?: Ref<HTMLInputElement> | undefined;
  /** What to pick and how to answer. */
  request: FileRequest;
};

/** A sidebar entry. */
type Place = { glyph: typeof FolderIcon; label: string; path: string };

/** The entries of a directory not listed yet. */
const NO_ENTRIES: readonly string[] = [];

/** A folder being named, and why the last try to make it failed. */
type NewFolder = { failure: string | undefined; name: string };

/**
 * A file picker drawn over its positioned parent only, so the rest of the
 * screen stays usable.
 *
 * Starts in `currentFolder`, or the home, and lists one directory at a time,
 * again whenever it changes; nothing is indexed. One box has the keyboard:
 * the filter, or the file name when saving. A `/` in the filter walks the
 * path like a shell (see `walked`).
 * Opening, a click or arrow key selects a file; Enter, a double click or the
 * button chooses it. Saving, the arrows pick a folder to enter and Enter
 * saves, asking first before replacing a file, which a second Enter does.
 * Clicking a directory enters it.
 *
 * Keys: arrows move, Enter opens, Backspace in an empty box goes up,
 * Ctrl+Enter confirms, Ctrl+H shows hidden files and Escape cancels. In
 * multi-select, Tab marks a file, as in fzf, and Ctrl+A every file listed.
 */
export const FilePicker = ({ ref, request }: Props) => {
  const titleId = useId();
  const listId = useId();
  const results = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const replaceTitleId = useId();
  const replaceNoteId = useId();
  const failureId = useId();
  const [box, setBox] = useStableRef(ref);
  const [directory, setDirectory] = useState(
    request.currentFolder ?? request.home,
  );
  const [query, setQuery] = useState("");
  // The highlighted row's path, or `undefined` for the default: the first row
  // below `..`, or none when saving, so Enter saves. A path, as rows move when
  // the folder changes.
  const [stepped, setStepped] = useState<string | undefined>(undefined);
  // Marked file paths for multi-select, in marking order.
  const [marks, setMarks] = useState<readonly string[]>([]);
  const [name, setName] = useState(request.suggestedName);
  // Whether the user is asked to confirm replacing a file. A new name or
  // folder ends the question.
  const [replacing, setReplacing] = useState(false);
  // Whether dotfiles show without a dot typed.
  const [hidden, setHidden] = useState(false);
  const [newFolder, setNewFolder] = useState<NewFolder | undefined>(undefined);
  // An index, as each change to the desktop's requests makes new filters.
  const [filterIndex, setFilterIndex] = useState(request.currentFilter ?? 0);
  const filter = request.filters?.[filterIndex];
  // Whether the last click entered a folder. The rest of a double click then
  // lands on what is listed in its place.
  const entered = useRef(false);
  const choose = (paths: readonly string[]) => {
    request.choose(paths, filter === undefined ? undefined : filterIndex);
  };

  const saving = request.mode === ChooserMode.Save;
  const listing = useListing(request.folders, directory);
  const entries =
    listing.state === ListingState.Listed ? listing.entries : NO_ENTRIES;
  const userFolders = useUserFolders(request.folders, request.home);
  const clash = saving ? clashOf(entries, name) : Clash.None;
  const accept = filter === undefined ? request.accept : filter.extensions;
  const { mode } = request;
  // Kept, so a key or a scroll doesn't sort a big folder again.
  const rows = useMemo(
    () => rowsIn({ accept, directory, entries, filter: query, hidden, mode }),
    [accept, directory, entries, query, hidden, mode],
  );
  const page = useScrolledPage(results, list, rows.length);
  const highlighted = highlightOf(
    rows,
    saving || (mode === ChooserMode.SaveInFolder && query === ""),
    stepped,
  );
  const current = highlighted === undefined ? undefined : rows[highlighted];
  const multiple = request.mode === ChooserMode.OpenMultiple;
  const answer = answerOf({
    clash,
    current,
    directory,
    listed: listing.state !== ListingState.Loading,
    marks,
    mode: request.mode,
    name,
  });
  const asking = replacing && clash === Clash.File;

  const stepTo = (at: number) => {
    setStepped(rows[at]?.path);
  };

  const go = (to: string) => {
    setDirectory(to);
    setQuery("");
    setStepped(undefined);
    setReplacing(false);
  };

  // Chooses the answer, asking first if it replaces a file. The name keeps the
  // keyboard, so what is typed past the question goes to it, not to Replace.
  const confirm = () => {
    if (answer !== undefined) {
      if (clash === Clash.File && !asking) {
        setReplacing(true);
        box.current?.focus();
      } else {
        choose(answer);
      }
    }
  };

  // Back from the replace question to the name.
  const reconsider = () => {
    setReplacing(false);
    box.current?.focus();
  };

  const closeNewFolder = () => {
    setNewFolder(undefined);
    box.current?.focus();
  };

  // Makes the folder named here and enters it, or says why it could not.
  const make = (named: string) => {
    const path = pathIn(directory, named);
    request.folders
      .create(path)
      .then((made) => {
        made.match({
          Err: (error) => {
            setNewFolder({ failure: failureOf(error), name: named });
          },
          Ok: () => {
            go(path);
            closeNewFolder();
          },
        });
      })
      .catch((error: unknown) => {
        log.error("The file picker could not make a folder", error);
      });
  };

  // Enter or double click: enters a directory, or chooses a file (or names
  // it, when saving).
  const open = (row: Row) => {
    switch (row.kind) {
      case RowKind.Parent:
      case RowKind.Directory: {
        go(row.path);
        break;
      }
      case RowKind.File: {
        openFile(row);
        break;
      }
    }
  };

  const openFile = (row: Row) => {
    switch (request.mode) {
      case ChooserMode.Open:
      case ChooserMode.OpenFolder:
      case ChooserMode.SaveInFolder: {
        choose([row.path]);
        break;
      }
      case ChooserMode.OpenMultiple: {
        choose(marks.length > 0 ? marks : [row.path]);
        break;
      }
      case ChooserMode.Save: {
        setName(row.name);
        setStepped(undefined);
        setReplacing(false);
        break;
      }
    }
  };

  // A single click: enters a directory, or selects a file and marks or names
  // it as the mode requires.
  const pick = (row: Row) => {
    if (row.kind === RowKind.File) {
      if (multiple) {
        setStepped(row.path);
        setMarks(toggled(marks, row.path));
      } else if (saving) {
        openFile(row);
      } else {
        setStepped(row.path);
      }
    } else {
      go(row.path);
    }
  };

  // Its two clicks marked and unmarked the file, or the reverse, so with other
  // files marked it may not be among them.
  const doubleClick = (row: Row) => {
    if (row.kind === RowKind.File) {
      if (multiple) {
        choose(marks.includes(row.path) ? marks : [...marks, row.path]);
      } else {
        openFile(row);
      }
    }
  };

  return (
    <dialog
      aria-labelledby={titleId}
      className={scrimStyles}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          if (asking) {
            reconsider();
          } else if (newFolder === undefined) {
            request.cancel();
          } else {
            closeNewFolder();
          }
        }
      }}
      open
    >
      <div className={panelStyles} data-surface="glass">
        <header className={headerStyles}>
          <span className={modeGlyphStyles}>
            <ModeGlyph mode={request.mode} />
          </span>
          <h2 className={titleStyles} id={titleId}>
            {request.title ?? titleOf(request.mode)}
          </h2>
        </header>
        <aside className={sidebarStyles}>
          <nav aria-label="Places" className={placesStyles}>
            {placesOf(request.home, userFolders).map(
              ({ glyph: Glyph, label, path }) => (
                <Button
                  aria-current={path === directory ? "location" : undefined}
                  beforeIcon={
                    <Glyph
                      size={ICON_SIZE}
                      weight={path === directory ? "fill" : "duotone"}
                    />
                  }
                  key={path}
                  onClick={() => {
                    go(path);
                  }}
                  // The keyboard stays in the box.
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  variant="ghost"
                >
                  {label}
                </Button>
              ),
            )}
          </nav>
        </aside>
        <section className={mainStyles}>
          <div className={locationStyles}>
            <nav aria-label="Path" className={pathBarStyles}>
              {crumbsOf(directory, request.home).map((crumb, at, crumbs) => (
                <span className={crumbStyles} key={crumb.path}>
                  {at > 0 && (
                    <span aria-hidden className={crumbSeparatorStyles}>
                      <CaretRightIcon size={12} weight="bold" />
                    </span>
                  )}
                  <Button
                    aria-current={
                      at === crumbs.length - 1 ? "location" : undefined
                    }
                    beforeIcon={
                      at === 0 ? <CrumbGlyph label={crumb.label} /> : undefined
                    }
                    onClick={() => {
                      go(crumb.path);
                    }}
                    // The keyboard stays in the box.
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    size="sm"
                    variant="ghost"
                  >
                    {crumb.label}
                  </Button>
                </span>
              ))}
            </nav>
            <div className={toolsStyles}>
              <Button
                aria-pressed={hidden}
                beforeIcon={
                  hidden ? (
                    <EyeIcon size={ICON_SIZE} />
                  ) : (
                    <EyeSlashIcon size={ICON_SIZE} />
                  )
                }
                onClick={() => {
                  setHidden(!hidden);
                }}
                // The keyboard stays in the box.
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                size="sm"
                variant="ghost"
              >
                Hidden files
              </Button>
              <Button
                beforeIcon={<FolderPlusIcon size={ICON_SIZE} />}
                onClick={() => {
                  setNewFolder({ failure: undefined, name: "" });
                }}
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                size="sm"
                variant="ghost"
              >
                New folder
              </Button>
            </div>
          </div>
          <ListFilter
            aria-label={saving ? "Name" : PROMPT}
            count={rows.length}
            highlighted={highlighted}
            listId={listId}
            onChange={(event) => {
              if (saving) {
                setName(event.target.value);
                setReplacing(false);
              } else {
                const to = walked({
                  directory,
                  home: request.home,
                  typed: event.target.value,
                });
                setDirectory(to.directory);
                setQuery(to.filter);
              }
              setStepped(undefined);
            }}
            onFocus={saving ? selectStem : undefined}
            onKeyDown={(event) => {
              const up = parentOf(directory);
              if (isChord(event, "h")) {
                event.preventDefault();
                setHidden(!hidden);
              } else if (multiple && isChord(event, "a")) {
                // Every file listed, as in a file manager, rather than the
                // filter's text.
                event.preventDefault();
                setMarks(withFiles(marks, rows));
              } else if (
                event.key === "Enter" &&
                !event.ctrlKey &&
                !event.metaKey
              ) {
                event.preventDefault();
                if (current === undefined) {
                  confirm();
                } else {
                  open(current);
                }
              } else if (event.key === "Tab" && !event.shiftKey && multiple) {
                // fzf's mark: this file, and on to the next.
                event.preventDefault();
                if (
                  current?.kind === RowKind.File &&
                  highlighted !== undefined
                ) {
                  setMarks(toggled(marks, current.path));
                  stepTo(steppedTo(highlighted, 1, rows.length));
                }
              } else if (
                event.key === "Backspace" &&
                event.currentTarget.value === "" &&
                up !== undefined
              ) {
                event.preventDefault();
                go(up);
              } else if (isConfirmChord(event)) {
                event.preventDefault();
                confirm();
              }
            }}
            onStep={stepTo}
            placeholder={saving ? "Name the file" : "Filter, or type a path"}
            prefixIcon={
              saving ? (
                <NameGlyph name={name} />
              ) : (
                <MagnifyingGlassIcon size={ICON_SIZE} />
              )
            }
            ref={setBox}
            scroller={results}
            size={saving ? "lg" : "md"}
            start={firstOf(rows) - 1}
            value={saving ? name : query}
          />
          {newFolder !== undefined && (
            <div className={newFolderStyles}>
              <Input
                aria-describedby={
                  newFolder.failure === undefined ? undefined : failureId
                }
                aria-invalid={newFolder.failure !== undefined}
                aria-label="Folder name"
                onChange={(event) => {
                  setNewFolder({
                    failure: undefined,
                    name: event.target.value,
                  });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    if (event.currentTarget.value !== "") {
                      make(event.currentTarget.value);
                    }
                  }
                }}
                placeholder="Name the new folder"
                prefixIcon={<FolderPlusIcon size={ICON_SIZE} />}
                ref={focusOnAttach}
                spellCheck={false}
                value={newFolder.name}
              />
              {newFolder.failure !== undefined && (
                <span className={failureStyles} id={failureId}>
                  {newFolder.failure}
                </span>
              )}
            </div>
          )}
          <div className={resultsStyles} ref={results}>
            <div aria-hidden className={columnsStyles}>
              <span>Name</span>
              <span className={kindHeadingStyles}>Kind</span>
            </div>
            <div
              aria-label={`Contents of ${shownPath(directory, request.home)}`}
              aria-multiselectable={multiple}
              className={listStyles}
              id={listId}
              // The keyboard stays in the box, also from the empty space below
              // the rows, where a double click on a folder can end.
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              ref={list}
              role="listbox"
              style={{ blockSize: placeOf(rows.length) }}
            >
              {onScreen(rows, page, highlighted).map(({ at, row }) => {
                const marked = marks.includes(row.path);
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the combobox handles the keyboard via `aria-activedescendant`
                  <div
                    // Excludes the kind column.
                    aria-label={row.name}
                    aria-posinset={at + 1}
                    // In multi-select, the marks are the selection; the
                    // highlight is only the cursor.
                    aria-selected={multiple ? marked : at === highlighted}
                    aria-setsize={rows.length}
                    className={rowStyles}
                    data-highlighted={at === highlighted ? "" : undefined}
                    data-marked={marked ? "" : undefined}
                    data-replaced={
                      clash === Clash.File &&
                      row.kind === RowKind.File &&
                      row.name === name
                        ? ""
                        : undefined
                    }
                    data-tone={toneOf(row)}
                    id={resultId(listId, at)}
                    key={`${toneOf(row)}:${row.path}`}
                    onClick={({ detail }) => {
                      if (detail < 2 || !entered.current) {
                        entered.current = row.kind !== RowKind.File;
                        pick(row);
                      }
                    }}
                    onDoubleClick={() => {
                      if (!entered.current) {
                        doubleClick(row);
                      }
                    }}
                    ref={at === highlighted ? keepInView : undefined}
                    role="option"
                    style={{ insetBlockStart: placeOf(at) }}
                    tabIndex={-1}
                  >
                    <span className={rowTileStyles} data-row-tile="">
                      <RowGlyph
                        highlighted={at === highlighted}
                        marked={marked}
                        row={row}
                      />
                    </span>
                    <span className={rowNameStyles}>{row.name}</span>
                    <span className={rowKindStyles}>{describe(row)}</span>
                  </div>
                );
              })}
            </div>
            <Emptiness
              listing={listing.state}
              query={query}
              shown={rows.some(({ kind }) => kind !== RowKind.Parent)}
            />
          </div>
        </section>
        {asking && answer !== undefined ? (
          <footer
            aria-describedby={replaceNoteId}
            aria-labelledby={replaceTitleId}
            className={replaceStyles}
            role="alertdialog"
          >
            <span className={replaceGlyphStyles}>
              <WarningIcon size={20} weight="fill" />
            </span>
            <div className={replaceTextStyles}>
              <strong className={replaceTitleStyles} id={replaceTitleId}>
                {`Replace “${name}”?`}
              </strong>
              <span className={replaceNoteStyles} id={replaceNoteId}>
                {`It is already in ${shownPath(directory, request.home)}. Its contents will be lost.`}
              </span>
            </div>
            <div className={actionsStyles}>
              <Button onClick={reconsider} variant="ghost">
                Go back
              </Button>
              <Button
                onClick={() => {
                  choose(answer);
                }}
                variant="danger"
              >
                Replace
              </Button>
            </div>
          </footer>
        ) : (
          <footer className={footerStyles}>
            {saving ? (
              <NameHint clash={clash} name={name} />
            ) : (
              <output
                aria-label="Selection"
                className={selectionStyles}
                data-empty={answer === undefined ? "" : undefined}
              >
                <Selection
                  answer={answer}
                  home={request.home}
                  marks={marks}
                  mode={request.mode}
                />
              </output>
            )}
            <div className={actionsStyles}>
              {request.controls}
              {request.filters !== undefined && filter !== undefined && (
                <Select
                  aria-label="File type"
                  onValueChange={(picked) => {
                    if (picked !== null) {
                      setFilterIndex(picked);
                    }
                  }}
                  options={request.filters.map((group, at) => ({
                    label: group.name,
                    value: at,
                  }))}
                  value={filterIndex}
                />
              )}
              <Button onClick={request.cancel} variant="ghost">
                Cancel
              </Button>
              <Button
                disabled={answer === undefined}
                onClick={confirm}
                variant="accent"
              >
                {request.acceptLabel ?? confirmOf(request.mode)}
              </Button>
            </div>
          </footer>
        )}
      </div>
    </dialog>
  );
};

/** Too narrow for the sidebar beside the list. */
const NARROW = "@container (max-width: 42rem)";

// Covers the parent so it cannot be clicked while it waits for an answer. Uses
// the library's glass scrim (see `ModalDialog`) and resets the native
// `dialog` box.
const scrimStyles = css({
  _starting: { opacity: 0 },
  backdropFilter: "blur({spacing.2.5}) saturate(140%)",
  backgroundColor: "color-mix(in oklab, {colors.backdrop} 55%, transparent)",
  blockSize: "auto",
  border: "none",
  color: "foreground",
  // The panel lays out by the box it covers, a window or a screen.
  containerType: "inline-size",
  display: "grid",
  // The panel keeps to the box and scrolls inside, so its buttons stay in it.
  gridTemplateRows: "minmax(0, 1fr)",
  inlineSize: "auto",
  inset: 0,
  margin: 0,
  maxBlockSize: "none",
  maxInlineSize: "none",
  opacity: 1,
  padding: 4,
  placeItems: "center",
  position: "absolute",
  transition: "opacity {durations.normal} {easings.out}",
});

// The library's glass surface (see `ModalDialog`). A header and footer across
// two columns, places and folder.
const panelStyles = grid({
  [NARROW]: {
    gridTemplateColumns: "minmax(0, 1fr)",
    gridTemplateRows: "auto auto minmax(0, 1fr) auto",
  },
  _before: {
    background:
      "linear-gradient(90deg, transparent, {colors.glassSheen}, transparent)",
    blockSize: "1px",
    content: '""',
    insetBlockStart: 0,
    insetInline: 0,
    position: "absolute",
    zIndex: 1,
  },
  _starting: {
    opacity: 0,
    transform: "translateY({spacing.3}) scale(0.96)",
  },
  // Fields sit on the panel as a soft fill, edged only under the pointer or
  // focus.
  "& :has(> [data-control])": {
    backgroundColor: "fill",
    borderRadius: "lg",
  },
  "& :has(> [data-control]):not(:hover, :focus-within)": {
    borderColor: "transparent",
  },
  backdropFilter: "blur({spacing.5}) saturate(180%)",
  backgroundColor: "glass",
  // Of the box it covers, a window or a screen: `vh` would measure the desk.
  blockSize: "min(100%, {spacing.168})",
  border: "1px solid {colors.glassEdge}",
  borderRadius: "xl",
  boxShadow: "modal",
  gap: 0,
  gridTemplateColumns: "{spacing.52} minmax(0, 1fr)",
  gridTemplateRows: "auto minmax(0, 1fr) auto",
  inlineSize: "100%",
  maxInlineSize: 240,
  overflow: "hidden",
  position: "relative",
  transition:
    "opacity {durations.normal} {easings.out}, transform {durations.normal} {easings.out}",
});

const headerStyles = hstack({
  borderBlockEnd: "1px solid {colors.border}",
  gap: 2.5,
  gridColumn: "1 / -1",
  paddingBlock: 3.5,
  paddingInline: 5,
});

const modeGlyphStyles = css({
  color: "accent",
  display: "inline-flex",
});

const titleStyles = css({
  fontSize: "md",
  fontWeight: "semibold",
  lineHeight: "tight",
  margin: 0,
});

// A strip over the list when narrow.
const sidebarStyles = flex({
  [NARROW]: {
    borderBlockEnd: "1px solid {colors.border}",
    borderInlineEnd: "none",
    overflowX: "auto",
    paddingBlock: 1.5,
    scrollbarColor: "{colors.border} transparent",
    scrollbarWidth: "thin",
  },
  backgroundColor: "fillSubtle",
  borderInlineEnd: "1px solid {colors.border}",
  direction: "column",
  gap: 6,
  minBlockSize: 0,
  overflowY: "auto",
  padding: 3,
});

const placesStyles = flex({
  [NARROW]: {
    "& > button": { flexShrink: 0, inlineSize: "auto" },
    flexDirection: "row",
  },
  "& > button": {
    fontSize: "sm",
    gap: 2.5,
    inlineSize: "100%",
    justifyContent: "flex-start",
  },
  "& > button[aria-current=location]": {
    backgroundColor: "fillSelected",
    color: "foreground",
    fontWeight: "semibold",
  },
  direction: "column",
  gap: 0.5,
});

const mainStyles = flex({
  direction: "column",
  gap: 3,
  minBlockSize: 0,
  minInlineSize: 0,
  // In a short window, the list keeps a few rows and this scrolls.
  overflowY: "auto",
  padding: 4,
});

const pathBarStyles = flex({
  "& [aria-current=location]": { color: "foreground", fontWeight: "semibold" },
  alignItems: "center",
  color: "muted",
  flexWrap: "wrap",
  marginInlineStart: -2,
  rowGap: 0.5,
});

// The path bar, then the folder's tools.
const locationStyles = hstack({
  gap: 2,
  justifyContent: "space-between",
  minInlineSize: 0,
});

const toolsStyles = hstack({
  flexShrink: 0,
  gap: 0.5,
});

const newFolderStyles = flex({
  direction: "column",
  gap: 1,
});

const failureStyles = css({
  color: "danger",
  fontSize: "sm",
});

const crumbStyles = hstack({
  gap: 0,
});

const crumbSeparatorStyles = css({
  _rtl: { transform: "scaleX(-1)" },
  color: "textFaint",
  display: "inline-flex",
  marginInline: 0.5,
});

const resultsStyles = flex({
  // Near white in light mode, as a document is.
  backgroundColor: {
    _light: "color-mix(in oklab, {colors.background} 80%, transparent)",
    base: "color-mix(in oklab, {colors.background} 30%, transparent)",
  },
  border: "1px solid {colors.border}",
  borderRadius: "lg",
  direction: "column",
  flex: "1 1 auto",
  minBlockSize: 40,
  overflowY: "auto",
  paddingBlockEnd: 1.5,
  paddingInline: 1.5,
  position: "relative",
  scrollbarColor: "{colors.border} transparent",
  scrollbarWidth: "thin",
  scrollPaddingBlockStart: 9,
});

const columnsStyles = grid({
  [NARROW]: { gridTemplateColumns: "minmax(0, 1fr)" },
  backdropFilter: "blur({spacing.3})",
  backgroundColor: "color-mix(in oklab, {colors.card} 70%, transparent)",
  color: "textFaint",
  columnGap: 3,
  fontSize: "overline",
  fontWeight: "semibold",
  gridTemplateColumns: "minmax(0, 1fr) {spacing.32}",
  insetBlockStart: 0,
  letterSpacing: "widest",
  marginBlockEnd: 1,
  marginInline: -1.5,
  paddingBlock: 2,
  // Matches the rows' insets so headers align with their columns.
  paddingInlineEnd: 3.5,
  paddingInlineStart: 13.5,
  position: "sticky",
  textTransform: "uppercase",
  zIndex: 1,
});

const kindHeadingStyles = css({
  [NARROW]: { display: "none" },
});

const listStyles = css({
  // A row's height, and the gap below it.
  "--row-pitch": "calc({spacing.10} + {spacing.0.5})",
  // Fills what the rows leave.
  flex: "1 0 auto",
  position: "relative",
});

const rowStyles = grid({
  [NARROW]: { gridTemplateColumns: "auto minmax(0, 1fr)" },
  _hoverEnabled: {
    backgroundColor: "fillSubtle",
  },
  "--tone": "{colors.muted}",
  // A plain glyph, teal for a folder and gray for anything else, so folders
  // stand out without a tile behind every row.
  "& [data-row-tile]": { color: "var(--tone)" },
  // A neutral wash: color is kept for focus and the main action.
  "&[data-highlighted]": {
    backgroundColor: "fillSelected",
  },
  "&[data-marked] [data-row-tile]": {
    backgroundColor: "accent",
    borderColor: "accent",
    color: "background",
  },
  // The file a save would replace.
  "&[data-replaced]": {
    backgroundColor: "color-mix(in oklab, {colors.warning} 14%, transparent)",
  },
  "&[data-tone=folder]": { "--tone": "{colors.accent}" },
  "&[data-tone=parent]": { color: "muted" },
  alignItems: "center",
  blockSize: 10,
  borderRadius: "md",
  color: "foreground",
  columnGap: 3,
  cursor: "pointer",
  gridTemplateColumns: "auto minmax(0, 1fr) {spacing.32}",
  insetInline: 0,
  paddingInline: 2,
  position: "absolute",
  transition: "background-color {durations.fast} {easings.out}",
  userSelect: "none",
});

const rowTileStyles = css({
  blockSize: 7,
  border: "1px solid transparent",
  borderRadius: "sm",
  display: "grid",
  inlineSize: 7,
  placeItems: "center",
  transition:
    "background-color {durations.fast} {easings.out}, border-color {durations.fast} {easings.out}, color {durations.fast} {easings.out}",
});

const rowNameStyles = css({
  // As the launcher's rows.
  fontSize: "md",
  fontWeight: "medium",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const rowKindStyles = css({
  [NARROW]: { display: "none" },
  color: "muted",
  fontSize: "sm",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const placeholderStyles = vstack({
  color: "muted",
  gap: 1.5,
  inset: 0,
  justifyContent: "center",
  padding: 6,
  pointerEvents: "none",
  position: "absolute",
  textAlign: "center",
});

const placeholderGlyphStyles = css({
  backgroundColor: "fillSubtle",
  borderRadius: "full",
  color: "textFaint",
  display: "inline-flex",
  marginBlockEnd: 2,
  padding: 4,
});

const placeholderTitleStyles = css({
  color: "foreground",
  fontSize: "md",
  fontWeight: "semibold",
});

const placeholderNoteStyles = css({
  fontSize: "sm",
});

// Both footers share a height, so the list keeps its size between them.
const footerStyles = hstack({
  borderBlockStart: "1px solid {colors.border}",
  gap: 4,
  gridColumn: "1 / -1",
  justifyContent: "space-between",
  minBlockSize: 16,
  paddingBlock: 3,
  paddingInline: 4,
});

// The footer while asking whether to replace a file.
const replaceStyles = hstack({
  backgroundColor: "color-mix(in oklab, {colors.warning} 12%, transparent)",
  borderBlockStart:
    "1px solid color-mix(in oklab, {colors.warning} 40%, transparent)",
  gap: 3,
  gridColumn: "1 / -1",
  minBlockSize: 16,
  paddingBlock: 3,
  paddingInline: 4,
});

const replaceGlyphStyles = css({
  color: "warning",
  display: "inline-flex",
  flexShrink: 0,
});

const replaceTextStyles = flex({
  direction: "column",
  flex: "1 1 auto",
  minInlineSize: 0,
});

const replaceTitleStyles = css({
  fontSize: "sm",
  fontWeight: "semibold",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const replaceNoteStyles = css({
  color: "muted",
  fontSize: "xs",
});

const clashHintStyles = hstack({
  "&[data-clash=file]": { color: "warning" },
  color: "muted",
  fontSize: "sm",
  gap: 2,
});

// Drawn as a chip only when there is a selection.
const selectionStyles = hstack({
  "&[data-empty]": {
    backgroundColor: "transparent",
    borderColor: "transparent",
    paddingInline: 0,
  },
  backgroundColor: "color-mix(in oklab, {colors.accent} 12%, transparent)",
  border: "1px solid color-mix(in oklab, {colors.accent} 30%, transparent)",
  borderRadius: "full",
  flex: "0 1 auto",
  fontSize: "sm",
  gap: 2,
  minInlineSize: 0,
  paddingBlock: 1,
  paddingInline: 3,
  transition:
    "background-color {durations.fast} {easings.out}, border-color {durations.fast} {easings.out}",
});

const selectionGlyphStyles = css({
  color: "accent",
  display: "inline-flex",
  flexShrink: 0,
});

const selectionCountStyles = css({
  color: "accent",
  flexShrink: 0,
  fontWeight: "semibold",
});

const selectionPathStyles = css({
  display: "flex",
  minInlineSize: 0,
  overflow: "hidden",
  whiteSpace: "nowrap",
});

// Truncates before the file name does.
const selectionFolderStyles = css({
  color: "muted",
  flexShrink: 1,
  minInlineSize: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const selectionNameStyles = css({
  flexShrink: 0,
  fontWeight: "semibold",
  maxInlineSize: "100%",
  overflow: "hidden",
  textOverflow: "ellipsis",
});

const selectionNoneStyles = css({
  color: "muted",
});

const actionsStyles = hstack({
  flexShrink: 0,
  gap: 2,
});

/** The sidebar icon for the request mode. */
const ModeGlyph = ({ mode }: { mode: ChooserMode }) => {
  switch (mode) {
    case ChooserMode.Open: {
      return <FileArrowUpIcon size={20} weight="fill" />;
    }
    case ChooserMode.OpenMultiple: {
      return <FilesIcon size={20} weight="fill" />;
    }
    case ChooserMode.OpenFolder: {
      return <FolderOpenIcon size={20} weight="fill" />;
    }
    case ChooserMode.Save:
    case ChooserMode.SaveInFolder: {
      return <FloppyDiskIcon size={20} weight="fill" />;
    }
  }
};

/** The icon for the path bar's first crumb: home or root. */
const CrumbGlyph = ({ label }: { label: string }) =>
  label === "~" ? (
    <HouseIcon size={14} weight="fill" />
  ) : (
    <HardDrivesIcon size={14} weight="fill" />
  );

/** The name box's icon: the kind of file the name makes. */
const NameGlyph = ({ name }: { name: string }) => {
  const Glyph = glyphOf(fileKindOf(name));
  return <Glyph size={ICON_SIZE} weight="duotone" />;
};

/** What is wrong with the name, if anything. Holds its place when empty. */
const NameHint = ({ clash, name }: { clash: Clash; name: string }) =>
  name.includes("/") ? (
    <span className={clashHintStyles} data-clash="file">
      <WarningIcon size={14} weight="fill" />A name can't have a /
    </span>
  ) : (
    <ClashHint clash={clash} />
  );

/** What saving under the name would hit. Holds its place when empty. */
const ClashHint = ({ clash }: { clash: Clash }) => {
  switch (clash) {
    case Clash.None: {
      return <span />;
    }
    case Clash.File: {
      return (
        <span className={clashHintStyles} data-clash="file">
          <WarningIcon size={14} weight="fill" />
          Replaces the file with this name
        </span>
      );
    }
    case Clash.Folder: {
      return (
        <span className={clashHintStyles} data-clash="folder">
          <FolderIcon size={14} weight="fill" />A folder has this name
        </span>
      );
    }
  }
};

/**
 * A row's icon: a check if marked, else its kind. Filled when highlighted,
 * since an outline icon loses contrast on the highlight, as in the launcher.
 */
const RowGlyph = ({
  highlighted,
  marked,
  row,
}: {
  highlighted: boolean;
  marked: boolean;
  row: Row;
}) => {
  if (marked) {
    return <CheckIcon size={ROW_ICON_SIZE} weight="bold" />;
  } else {
    switch (row.kind) {
      case RowKind.Parent: {
        return <ArrowBendLeftUpIcon size={ROW_ICON_SIZE} weight="bold" />;
      }
      case RowKind.Directory: {
        return highlighted ? (
          <FolderOpenIcon size={ROW_ICON_SIZE} weight="fill" />
        ) : (
          <FolderIcon size={ROW_ICON_SIZE} weight="fill" />
        );
      }
      case RowKind.File: {
        const Glyph = glyphOf(fileKindOf(row.name));
        return (
          <Glyph
            size={ROW_ICON_SIZE}
            weight={highlighted ? "fill" : "duotone"}
          />
        );
      }
    }
  }
};

/**
 * The empty-state message for an unreadable folder, an empty folder or a
 * filter with no matches. Shows nothing while loading, to avoid a flash.
 */
const Emptiness = ({
  listing,
  query,
  shown,
}: {
  listing: ListingState;
  query: string;
  shown: boolean;
}) => {
  switch (listing) {
    case ListingState.Loading: {
      return undefined;
    }
    case ListingState.Unreadable: {
      return (
        <Placeholder
          glyph={<LockIcon size={PLACEHOLDER_ICON_SIZE} weight="duotone" />}
          note="It isn't there, or it isn't yours to read."
          title="Can't open this folder"
        />
      );
    }
    case ListingState.Listed: {
      if (shown) {
        return undefined;
      } else {
        return query === "" ? (
          <Placeholder
            glyph={
              <FolderOpenIcon size={PLACEHOLDER_ICON_SIZE} weight="duotone" />
            }
            note="Nothing here to pick."
            title="This folder is empty"
          />
        ) : (
          <Placeholder
            glyph={
              <MagnifyingGlassIcon
                size={PLACEHOLDER_ICON_SIZE}
                weight="duotone"
              />
            }
            note="Type a / to go somewhere else."
            title={`Nothing here matches “${query}”`}
          />
        );
      }
    }
  }
};

const Placeholder = ({
  glyph,
  note,
  title,
}: {
  glyph: ReactNode;
  note: string;
  title: string;
}) => (
  <div className={placeholderStyles}>
    <span className={placeholderGlyphStyles}>{glyph}</span>
    <span className={placeholderTitleStyles}>{title}</span>
    <span className={placeholderNoteStyles}>{note}</span>
  </div>
);

/** The footer chip showing what the confirm button would choose. */
const Selection = ({
  answer,
  home,
  marks,
  mode,
}: {
  answer: readonly string[] | undefined;
  home: string;
  marks: readonly string[];
  mode: ChooserMode;
}) => {
  if (answer === undefined) {
    return (
      <span className={selectionNoneStyles}>
        {mode === ChooserMode.Save ? "Name the file" : "Nothing selected"}
      </span>
    );
  } else if (marks.length > 0) {
    return (
      <>
        <span className={selectionCountStyles}>
          {marks.length === 1 ? "1 file" : `${marks.length.toString()} files`}
        </span>
        <span className={selectionFolderStyles}>
          {marks
            .map((path) => path.slice(path.lastIndexOf("/") + 1))
            .join(", ")}
        </span>
      </>
    );
  } else {
    return (
      <>
        <span className={selectionGlyphStyles}>
          {mode === ChooserMode.OpenFolder ||
          mode === ChooserMode.SaveInFolder ? (
            <FolderIcon size={ICON_SIZE} weight="fill" />
          ) : (
            <CheckIcon size={ICON_SIZE} weight="bold" />
          )}
        </span>
        {answer.map((path) => (
          <SelectedPath key={path} path={shownPath(path, home)} />
        ))}
      </>
    );
  }
};

/**
 * A selected path, with the folder dimmed and truncated first so the file
 * name stays visible.
 */
const SelectedPath = ({ path }: { path: string }) => {
  const cut = path.lastIndexOf("/") + 1;
  return (
    <span className={selectionPathStyles}>
      <span className={selectionFolderStyles}>{path.slice(0, cut)}</span>
      <span className={selectionNameStyles}>{path.slice(cut)}</span>
    </span>
  );
};

/**
 * The sidebar entries: home, the user's folders, and root. Each user folder
 * goes by its own name, which may be in the user's language.
 */
const placesOf = (
  home: string,
  userFolders: readonly UserPlace[],
): readonly Place[] => [
  { glyph: HouseIcon, label: "Home", path: home },
  ...userFolders.map(({ folder, path }) => ({
    glyph: USER_FOLDER_GLYPHS[folder],
    label: path.slice(path.lastIndexOf("/") + 1),
    path,
  })),
  { glyph: HardDrivesIcon, label: "Computer", path: "/" },
];

/** How far down the list the row at `at` starts. */
const placeOf = (at: number): string =>
  `calc(${at.toString()} * var(--row-pitch))`;

/** The default highlight: the first row below `..`. */
const firstOf = (rows: readonly Row[]): number =>
  rows[0]?.kind === RowKind.Parent && rows.length > 1 ? 1 : 0;

/**
 * The row to highlight: `stepped`, the path of the one stepped to, or none if
 * it is gone, so another file isn't opened in its place. With none stepped to,
 * none if Enter `saves`, and else the first.
 */
const highlightOf = (
  rows: readonly Row[],
  saves: boolean,
  stepped: string | undefined,
): number | undefined => {
  if (stepped === undefined) {
    return saves ? undefined : highlightIn(rows.length, firstOf(rows));
  } else {
    const at = rows.findIndex(({ path }) => path === stepped);
    return at === -1 ? undefined : at;
  }
};

/**
 * The paths the picker would return now, or `undefined` if nothing valid is
 * selected. A folder request returns the current directory; multi-select
 * returns the marks, or the highlighted file if none; a save returns the name
 * in the current directory, unless a folder has it or the directory isn't
 * listed yet, when nobody knows whether a file has it.
 */
const answerOf = ({
  clash,
  current,
  directory,
  listed,
  marks,
  mode,
  name,
}: {
  clash: Clash;
  current: Row | undefined;
  directory: string;
  listed: boolean;
  marks: readonly string[];
  mode: ChooserMode;
  name: string;
}): readonly string[] | undefined => {
  const file = current?.kind === RowKind.File ? [current.path] : undefined;
  switch (mode) {
    case ChooserMode.Open: {
      return file;
    }
    case ChooserMode.OpenMultiple: {
      return marks.length > 0 ? marks : file;
    }
    case ChooserMode.OpenFolder:
    case ChooserMode.SaveInFolder: {
      return [directory];
    }
    case ChooserMode.Save: {
      return !listed ||
        name === "" ||
        name === "." ||
        name === ".." ||
        name.includes("/") ||
        clash === Clash.Folder
        ? undefined
        : [pathIn(directory, name)];
    }
  }
};

/** `marks` with every file in `rows`. */
const withFiles = (
  marks: readonly string[],
  rows: readonly Row[],
): readonly string[] => [
  ...new Set([
    ...marks,
    ...rows.filter(({ kind }) => kind === RowKind.File).map(({ path }) => path),
  ]),
];

/** `marks` with `path` toggled. */
const toggled = (marks: readonly string[], path: string): readonly string[] =>
  marks.includes(path)
    ? marks.filter((marked) => marked !== path)
    : [...marks, path];

/** The Kind column text for a row. */
const describe = (row: Row): string => {
  switch (row.kind) {
    case RowKind.Parent: {
      return "Up a folder";
    }
    case RowKind.Directory: {
      return "Folder";
    }
    case RowKind.File: {
      return kindLabel(row.name);
    }
  }
};

const glyphOf = (kind: FileKind): typeof FileIcon => {
  switch (kind) {
    case FileKind.Archive: {
      return FileZipIcon;
    }
    case FileKind.Audio: {
      return FileAudioIcon;
    }
    case FileKind.Code: {
      return FileCodeIcon;
    }
    case FileKind.Document: {
      return FileTextIcon;
    }
    case FileKind.Image: {
      return FileImageIcon;
    }
    case FileKind.Pdf: {
      return FilePdfIcon;
    }
    case FileKind.Video: {
      return FileVideoIcon;
    }
    case FileKind.Other: {
      return FileIcon;
    }
  }
};

/** A row's `data-tone`, which sets its tile color. */
const toneOf = (row: Row): string => {
  switch (row.kind) {
    case RowKind.Parent: {
      return "parent";
    }
    case RowKind.Directory: {
      return "folder";
    }
    case RowKind.File: {
      return fileToneOf(fileKindOf(row.name));
    }
  }
};

const fileToneOf = (kind: FileKind): string => {
  switch (kind) {
    case FileKind.Archive: {
      return "archive";
    }
    case FileKind.Audio: {
      return "audio";
    }
    case FileKind.Code: {
      return "code";
    }
    case FileKind.Document: {
      return "document";
    }
    case FileKind.Image: {
      return "image";
    }
    case FileKind.Pdf: {
      return "pdf";
    }
    case FileKind.Video: {
      return "video";
    }
    case FileKind.Other: {
      return "other";
    }
  }
};

const titleOf = (mode: ChooserMode): string => {
  switch (mode) {
    case ChooserMode.Open: {
      return "Open a file";
    }
    case ChooserMode.OpenMultiple: {
      return "Open files";
    }
    case ChooserMode.OpenFolder: {
      return "Choose a folder";
    }
    case ChooserMode.Save: {
      return "Save as";
    }
    case ChooserMode.SaveInFolder: {
      return "Save in a folder";
    }
  }
};

const confirmOf = (mode: ChooserMode): string => {
  switch (mode) {
    case ChooserMode.Open:
    case ChooserMode.OpenMultiple: {
      return "Open";
    }
    case ChooserMode.OpenFolder: {
      return "Choose";
    }
    case ChooserMode.Save:
    case ChooserMode.SaveInFolder: {
      return "Save";
    }
  }
};

/** Ctrl+Enter, or Cmd+Enter: confirms whatever is highlighted. */
const isConfirmChord = (event: KeyboardEvent): boolean =>
  event.key === "Enter" && (event.ctrlKey || event.metaKey);

/** Selects the name up to its extension, so typing keeps the extension. */
const selectStem = (event: FocusEvent<HTMLInputElement>) => {
  event.currentTarget.setSelectionRange(0, stemEnd(event.currentTarget.value));
};

/** Ctrl, or Cmd, and `key`. */
const isChord = (event: KeyboardEvent, key: string): boolean =>
  caseFolded(event) === key && (event.ctrlKey || event.metaKey);

/** Why a folder could not be made, for the user. */
const failureOf = (error: SystemError): string => {
  switch (error.kind) {
    case SystemErrorKind.AlreadyExists: {
      return "Something here already has that name";
    }
    case SystemErrorKind.PermissionDenied: {
      return "You can't make folders here";
    }
    default: {
      return error.message;
    }
  }
};
