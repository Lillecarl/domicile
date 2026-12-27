/// <reference types="@domicile-desktop/sdk-react/elements" />

import { Engine } from "@domicile-desktop/manganese-address/search";
import { ProfileChip } from "@domicile-desktop/manganese-browser/ProfileChip";
import type { BrowserProfile } from "@domicile-desktop/sdk/desktop/browser";
import type { FilePreview } from "@domicile-desktop/sdk/file-preview";
import { FilePreviewKind } from "@domicile-desktop/sdk/file-preview";
import { logger } from "@domicile-desktop/sdk/logger";
import {
  WEBVIEW_FAVICON_CHANGE_EVENT,
  WEBVIEW_GUEST_FOCUS_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { ListFilter } from "@domicile-desktop/sdk-component-library/ListFilter";
import { highlightIn } from "@domicile-desktop/sdk-component-library/list-walk";
import { Marked } from "@domicile-desktop/sdk-component-library/Marked";
import { ModalDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { ResultList } from "@domicile-desktop/sdk-component-library/ResultList";
import {
  LogoTile,
  RowTile,
} from "@domicile-desktop/sdk-component-library/RowTile";
import { AppWindowIcon } from "@phosphor-icons/react/dist/ssr/AppWindow";
import { BinaryIcon } from "@phosphor-icons/react/dist/ssr/Binary";
import { BookmarkSimpleIcon } from "@phosphor-icons/react/dist/ssr/BookmarkSimple";
import { CircleNotchIcon } from "@phosphor-icons/react/dist/ssr/CircleNotch";
import { DetectiveIcon } from "@phosphor-icons/react/dist/ssr/Detective";
import { FileIcon } from "@phosphor-icons/react/dist/ssr/File";
import { FileXIcon } from "@phosphor-icons/react/dist/ssr/FileX";
import { FolderIcon } from "@phosphor-icons/react/dist/ssr/Folder";
import { FolderDashedIcon } from "@phosphor-icons/react/dist/ssr/FolderDashed";
import { GithubLogoIcon } from "@phosphor-icons/react/dist/ssr/GithubLogo";
import { GlobeSimpleIcon } from "@phosphor-icons/react/dist/ssr/GlobeSimple";
import { GoogleLogoIcon } from "@phosphor-icons/react/dist/ssr/GoogleLogo";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/ssr/MagnifyingGlass";
import { TabsIcon } from "@phosphor-icons/react/dist/ssr/Tabs";
import { UserCircleIcon } from "@phosphor-icons/react/dist/ssr/UserCircle";
import { YoutubeLogoIcon } from "@phosphor-icons/react/dist/ssr/YoutubeLogo";
import type { ReactNode, RefObject } from "react";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { css } from "../styled-system/css";
import { hstack, vstack } from "../styled-system/patterns";
import { AppGlancePreview } from "./AppGlancePreview";
import { AudioPreview } from "./AudioPreview";
import type { After } from "./after";
import { afterMs } from "./after";
import type { AppGlance } from "./app-glance";
import type { Choice } from "./choices";
import {
  ChoiceKind,
  choicesFor,
  launchOf,
  offersPages,
  openWithOf,
  PRIVATE_TAG,
} from "./choices";
import { FolderPreview } from "./FolderPreview";
import type { FileRow } from "./file-row";
import type { DesktopEntry, FoundApps } from "./found-apps";
import type { Launch } from "./launch";
import type { LearnedIcons } from "./learned-icons";
import { learnedIcons, learnIcon } from "./learned-icons";
import { homeUrl, MediaKind, mediaOf } from "./media";
import type { OpenWindow } from "./open-window";
import { TextPreview } from "./TextPreview";
import type { Found } from "./useFound";
import { useFound } from "./useFound";
import { useFoundApps } from "./useFoundApps";
import { usePreview } from "./usePreview";
import { useSettled } from "./useSettled";
import { VideoPreview } from "./VideoPreview";
import { WikipediaLogoIcon } from "./WikipediaLogoIcon";

const log = logger("launcher");

/** The box's accessible name. */
const PROMPT = "Open an app, a file, a URL, or search";

/** The box's placeholder: the prompt, naming a few tags so people find them. */
const PLACEHOLDER = `${PROMPT}. Try !yt, !wiki or !gh.`;

/**
 * How long the highlight must rest on a row before it is previewed. Long
 * enough to skip previews while typing, short enough to feel immediate.
 */
const PREVIEW_SETTLE = afterMs(200);

/** `WheelEvent.DOM_DELTA_PIXEL`. */
const DOM_DELTA_PIXEL = 0;

/** Glyph size in a preview pane with no image. */
const EMPTY_ICON_SIZE = 64;

/** What `!t` does, as its row and preview say it. */
const PAGES_TAG_DOES = "Switch to an open page";

/** No app has a glance. */
const NO_GLANCES: ReadonlyMap<string, AppGlance> = new Map();

/** No window is open. */
const NO_WINDOWS: readonly OpenWindow[] = [];

/** Glyph size in the box and the indexing notice. */
const ICON_SIZE = 16;

type Props = {
  /** Whether it opened over a private browser, so the box starts with `!p`. */
  fromPrivate: boolean;
  /**
   * What the shell knows of some apps, by desktop entry id, such as an
   * inbox's unread mail. Their previews show it instead of what they run.
   */
  glances?: ReadonlyMap<string, AppGlance>;
  /** What the box starts with, after the `!p` of `fromPrivate`. */
  line?: string;
  /** Called once it has finished closing, its exit animation included. */
  onClosed: () => void;
  /** Called on Escape or a backdrop click. The desktop decides what to do. */
  onDismiss: () => void;
  onLaunch: (launch: Launch) => void;
  open: boolean;
  /**
   * Whether an app opens the file at `path`, relative to home, asked before
   * opening one, so the launcher can ask what to open it with when none does.
   */
  opens: (path: string) => Promise<boolean>;
  /**
   * Results for the empty query, fetched before opening so they render with
   * the panel. See `useOpeningApps`.
   */
  opening: FoundApps;
  /**
   * The button that opened it, for it to spring from. Without one, as from
   * `mod+space`, it grows in the middle of its screen.
   */
  origin?: Element | undefined;
  /** Reads a file's preview. */
  preview: Preview;
  /** The desk's browser profiles, each with a tag that opens rows in it. */
  profiles: readonly BrowserProfile[];
  /** Asks the host for files in home matching a query. */
  search: Search;
  /** Searches the applications and bookmarks for a query. */
  searchApps: SearchApps;
  /** The screen to open on: the one with keyboard focus. */
  screen: string;
  /** Waits for the highlight to rest on a row before previewing it. */
  settle?: After;
  /**
   * The empty box's hint. Defaults to what the launcher opens, naming a few
   * tags.
   */
  hint?: string | undefined;
  /** The open windows, which rows switch to. */
  windows?: readonly OpenWindow[];
};

/** Search home for files matching a query. */
type Search = (query: string) => Promise<Found>;

/** Search for applications matching a query. */
type SearchApps = (query: string) => Promise<FoundApps>;

/** Fetch a file's preview. */
type Preview = (path: string) => Promise<FilePreview>;

/** Record the icon a bookmark's page names. */
type Learn = (bookmark: string, icon: string) => void;

/**
 * The launcher: a search box that runs an application or opens a file, URL or
 * search. Opened with `mod+space`.
 *
 * It never closes itself. Open state lives in the desktop's reducer, so
 * Escape and backdrop clicks call `onDismiss`; a local copy of the state could
 * drift from the desktop's.
 */
export const Launcher = memo(
  ({
    fromPrivate,
    glances = NO_GLANCES,
    hint = PLACEHOLDER,
    line = "",
    onClosed,
    onDismiss,
    onLaunch,
    open,
    opening,
    opens,
    origin,
    preview,
    profiles,
    screen,
    search,
    searchApps,
    settle = PREVIEW_SETTLE,
    windows = NO_WINDOWS,
  }: Props) => (
    <ModalDialog
      // Keyboard-driven, so no close button; Escape closes it.
      closeButton={false}
      onOpenChange={(next) => {
        if (!next) {
          onDismiss();
        }
      }}
      onOpenChangeComplete={(next) => {
        if (!next) {
          onClosed();
        }
      }}
      open={open}
      origin={origin}
      // The shell refocuses the focused window. Focusing a browser window's
      // view would read as a click in it and move the keyboard there.
      returnFocus={false}
      screen={screen}
      // Wide enough for the rows and a readable preview side by side.
      size="xl"
      // Translucent, so the desktop stays visible behind a brief overlay.
      surface="glass"
      // The search box heads the panel, so the title is for screen readers.
      title="Open"
      titleHidden
    >
      {/*
      Inside the dialog so it unmounts on close, and every open starts with an
      empty box without an effect to reset it.
    */}
      <Query
        fromPrivate={fromPrivate}
        glances={glances}
        hint={hint}
        line={line}
        onLaunch={onLaunch}
        open={open}
        opening={opening}
        opens={opens}
        preview={preview}
        profiles={profiles}
        search={search}
        searchApps={searchApps}
        settle={settle}
        windows={windows}
      />
    </ModalDialog>
  ),
);

type QueryProps = {
  fromPrivate: boolean;
  glances: ReadonlyMap<string, AppGlance>;
  hint: string;
  line: string;
  onLaunch: (launch: Launch) => void;
  /** Whether it is open, rather than drawn while it closes. */
  open: boolean;
  opens: (path: string) => Promise<boolean>;
  opening: FoundApps;
  preview: Preview;
  profiles: readonly BrowserProfile[];
  search: Search;
  searchApps: SearchApps;
  settle: After;
  windows: readonly OpenWindow[];
};

/**
 * The search box, result list and preview.
 *
 * A combobox over a listbox: focus stays in the box and
 * `aria-activedescendant` marks the highlighted row.
 */
const Query = ({
  fromPrivate,
  glances,
  hint,
  line,
  onLaunch,
  open,
  opening,
  opens,
  preview,
  profiles,
  search,
  searchApps,
  settle,
  windows,
}: QueryProps) => {
  const listId = useId();
  const [query, setQuery] = useState(
    `${fromPrivate ? `${PRIVATE_TAG} ` : ""}${line}`,
  );
  // The key of the row walked to, or `undefined` for the first. A key, as
  // files found late, or while the home is indexed, move the rows.
  const [stepped, setStepped] = useState<string | undefined>(undefined);

  const found = useFound(search, query);
  const offered = useFoundApps(searchApps, query, opening);
  // Memoized, so a render that changes no input keeps the rows.
  const choices = useMemo(
    () =>
      choicesFor(
        query,
        found.files,
        offered.apps,
        offered.bookmarks,
        profiles,
        windows,
      ),
    [found.files, offered.apps, offered.bookmarks, profiles, query, windows],
  );
  const matched = matchedIn(choices, found.matched);
  const highlighted = highlightIn(
    choices.length,
    Math.max(
      choices.findIndex((choice) => keyOf(choice) === stepped),
      0,
    ),
  );
  const stepTo = (at: number) => {
    const choice = choices[at];
    setStepped(choice === undefined ? undefined : keyOf(choice));
  };
  const chosen = highlighted === undefined ? undefined : choices[highlighted];
  // The previewed row: the highlighted one once it has settled, else the
  // previous one. Settles by key, since a choice is a new object per search.
  const shown = useSettled(
    chosen,
    chosen === undefined ? undefined : keyOf(chosen),
    settle,
  );
  const box = useRef<HTMLInputElement>(null);
  const pane = useRef<HTMLElement>(null);
  const results = useRef<HTMLDivElement>(null);
  // Icons learned from bookmark previews. Read on open and on each new icon.
  const [learned, setLearned] = useState(learnedIcons);
  const learn = useCallback((bookmark: string, icon: string) => {
    learnIcon(bookmark, icon);
    setLearned(learnedIcons());
  }, []);

  // Whether the launcher is still open, for an answer that comes late, even
  // while it is drawn closing.
  const isOpen = useRef(false);
  useEffect(() => {
    isOpen.current = open;
    return () => {
      isOpen.current = false;
    };
  }, [open]);

  // A tag fills in the box; any other row launches, asking what to open a
  // file with if `openWith` or no app opens it.
  const choose = (choice: Choice, openWith: boolean) => {
    if (
      choice.kind === ChoiceKind.Tag ||
      choice.kind === ChoiceKind.PagesTag ||
      choice.kind === ChoiceKind.ProfileTag
    ) {
      setQuery(choice.line);
      setStepped(undefined);
    } else if (choice.kind === ChoiceKind.File && !openWith) {
      const { path } = choice.row;
      opens(path).then(
        (opened) => {
          if (isOpen.current) {
            onLaunch(opened ? launchOf(choice) : openWithOf(choice));
          }
        },
        (error: unknown) => {
          log.error(`Failed to tell what opens ${path}`, error);
        },
      );
    } else {
      onLaunch(openWith ? openWithOf(choice) : launchOf(choice));
    }
  };

  // Not while it closes, when the press that closed it may be going to a window
  // on another screen.
  useEffect(
    () => (open ? keepKeyboardIn(mounted(box), mounted(pane)) : undefined),
    [open],
  );
  useEffect(() => scrollOnWheel(mounted(pane)), []);

  return (
    <div className={panelStyles}>
      <div className={searchStyles}>
        <ListFilter
          // A placeholder isn't an accessible name, and browser address bars are
          // comboboxes too, so this needs a label.
          aria-label={PROMPT}
          autoFocus
          count={choices.length}
          flush
          highlighted={highlighted}
          listId={listId}
          onChange={(event) => {
            setQuery(event.target.value);
            // Reset, since the old index refers to the previous list.
            setStepped(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && chosen !== undefined) {
              // Taken, or the engine forwards it to the window the launch
              // focuses.
              event.preventDefault();
              choose(chosen, event.shiftKey);
            } else if (event.key === "Tab") {
              // Keep focus in the box (see `keepKeyboardIn`), and fill in a
              // highlighted tag as a shell completes a word.
              event.preventDefault();
              if (
                chosen?.kind === ChoiceKind.Tag ||
                chosen?.kind === ChoiceKind.PagesTag ||
                chosen?.kind === ChoiceKind.ProfileTag
              ) {
                choose(chosen, false);
              }
            }
          }}
          onStep={stepTo}
          placeholder={hint}
          prefixIcon={<MagnifyingGlassIcon size={ICON_SIZE} />}
          ref={box}
          scroller={results}
          size="lg"
          // Match count, like a find bar's. None over rows that only search.
          suffixIcon={
            matched > 0 && (
              <span aria-hidden="true" className={countStyles}>
                {`${matched.toString()} matched`}
              </span>
            )
          }
          value={query}
        />
      </div>
      <div className={splitStyles}>
        {/*
          Fixed size, so the panel doesn't resize as results change while
          typing.
        */}
        <div className={resultsStyles} ref={results}>
          <ResultList
            highlighted={highlighted}
            id={listId}
            items={choices}
            keyOf={keyOf}
            label="Results"
            onChoose={(choice) => {
              choose(choice, false);
            }}
            onHighlight={stepTo}
          >
            {(choice) => (
              <ChoiceRow choice={choice} learned={learned} query={query} />
            )}
          </ResultList>
          {/*
            After the rows, in the scroll area but outside the listbox, which
            may hold only options.
          */}
          {found.indexing && <StillIndexing />}
        </div>
        <section aria-label="Preview" className={previewStyles} ref={pane}>
          <PreviewOf
            choice={shown}
            glances={glances}
            onLearn={learn}
            preview={preview}
          />
        </section>
      </div>
    </div>
  );
};

/**
 * How many apps, bookmarks, windows and files the query matched. `files` is
 * how many files the host found, and it sends only the first of them.
 */
const matchedIn = (choices: readonly Choice[], files: number): number =>
  choices.filter(
    ({ kind }) =>
      kind === ChoiceKind.App ||
      kind === ChoiceKind.Bookmark ||
      kind === ChoiceKind.Window,
  ).length + (choices.some(({ kind }) => kind === ChoiceKind.File) ? files : 0);

/** A ref's element, which must be mounted (as it is inside an effect). */
const mounted = <T,>(ref: RefObject<T | null>): T => {
  if (ref.current === null) {
    throw new Error("An effect ran before its element was mounted");
  }
  return ref.current;
};

/**
 * Keep focus in `box`: block focus changes from presses anywhere in the
 * document, and reclaim it from a preview in `pane`: a page, a PDF's frame or a
 * song's player, which take it on a press all the same. Returns a cleanup.
 *
 * Listens on the document because the dialog's title and footer are outside
 * the panel.
 */
const keepKeyboardIn = (
  box: HTMLInputElement,
  pane: HTMLElement,
): (() => void) => {
  const document = box.ownerDocument;
  const stayPut = (event: MouseEvent) => {
    if (event.target !== box) {
      event.preventDefault();
    }
  };
  const takeBack = () => {
    box.focus();
  };
  // A frame that takes the focus fires no `focusin`, only the window's `blur`.
  // Taken back after it: during it, the box looks focused but the engine still
  // sends the keys to the frame.
  const waiting = new Set<ReturnType<typeof setTimeout>>();
  const takeBackFromFrame = () => {
    const wait = setTimeout(() => {
      waiting.delete(wait);
      if (pane.contains(document.activeElement)) {
        takeBack();
      }
    }, 0);
    waiting.add(wait);
  };
  document.addEventListener("mousedown", stayPut);
  document.addEventListener(WEBVIEW_GUEST_FOCUS_EVENT, takeBack);
  pane.addEventListener("focusin", takeBack);
  globalThis.addEventListener("blur", takeBackFromFrame);
  return () => {
    document.removeEventListener("mousedown", stayPut);
    document.removeEventListener(WEBVIEW_GUEST_FOCUS_EVENT, takeBack);
    pane.removeEventListener("focusin", takeBack);
    globalThis.removeEventListener("blur", takeBackFromFrame);
    for (const wait of waiting) {
      clearTimeout(wait);
    }
  };
};

/**
 * Scroll `pane` on wheel events. The engine scrolls only a focused pane, not
 * one under the pointer. Returns a cleanup.
 *
 * Handles pixel deltas only, which is all Chromium sends.
 */
const scrollOnWheel = (pane: HTMLElement): (() => void) => {
  const scroll = (event: WheelEvent) => {
    if (event.deltaMode !== DOM_DELTA_PIXEL) {
      throw new RangeError(
        `unexpected WheelEvent.deltaMode: ${event.deltaMode.toString()}`,
      );
    }
    event.preventDefault();
    pane.scrollBy(event.deltaX, event.deltaY);
  };
  // Not passive, so it can cancel the engine's scroll and avoid doubling it.
  pane.addEventListener("wheel", scroll, { passive: false });
  return () => {
    pane.removeEventListener("wheel", scroll);
  };
};

/** One row's content, by choice kind. */
const ChoiceRow = ({
  choice,
  learned,
  query,
}: {
  choice: Choice;
  learned: LearnedIcons;
  query: string;
}) => {
  switch (choice.kind) {
    case ChoiceKind.App: {
      return (
        <>
          <AppTile icon={choice.entry.icon} />
          <span className={rowNameStyles}>
            <Marked query={query} text={choice.entry.name} />
          </span>
        </>
      );
    }
    case ChoiceKind.Bookmark: {
      return (
        <>
          {/* Keyed on the icons, so a failed load doesn't stick when a new
              icon is learned. */}
          <BookmarkTile
            found={choice.icon}
            key={`${choice.url} ${learned[choice.url] ?? ""}`}
            learned={learned[choice.url]}
          />
          <span className={rowNameStyles}>
            <Marked query={query} text={choice.name} />
          </span>
        </>
      );
    }
    case ChoiceKind.File: {
      return <FileChoice query={query} row={choice.row} />;
    }
    case ChoiceKind.Window: {
      return <WindowChoice query={query} window={choice.window} />;
    }
    case ChoiceKind.Site: {
      return (
        <>
          <RowTile icon={choice.isPrivate ? DetectiveIcon : GlobeSimpleIcon} />
          <span className={rowNameStyles}>
            <span className={rowVerbStyles}>Go to</span> {choice.url}
            <InWhere choice={choice} />
          </span>
        </>
      );
    }
    case ChoiceKind.Search: {
      return (
        <>
          <RowTile
            icon={choice.isPrivate ? DetectiveIcon : MagnifyingGlassIcon}
          />
          <span className={rowNameStyles}>
            <span className={rowVerbStyles}>Search for</span> {choice.query}
            <InWhere choice={choice} />
          </span>
        </>
      );
    }
    case ChoiceKind.Tag: {
      return (
        <>
          <RowTile icon={tagLogoOf(choice.engine)} />
          <span className={rowNameStyles}>
            <Marked query={query} text={choice.tag} />{" "}
            <span className={rowVerbStyles}>{tagDoesOf(choice.engine)}</span>
          </span>
        </>
      );
    }
    case ChoiceKind.PagesTag: {
      return (
        <>
          <RowTile icon={TabsIcon} />
          <span className={rowNameStyles}>
            <Marked query={query} text={choice.tag} />{" "}
            <span className={rowVerbStyles}>{PAGES_TAG_DOES}</span>
          </span>
        </>
      );
    }
    case ChoiceKind.ProfileTag: {
      return (
        <>
          <RowTile icon={profileIconOf(choice.profile)} />
          <span className={rowNameStyles}>
            <Marked query={query} text={choice.tag} />{" "}
            <span className={rowVerbStyles}>Open in</span>{" "}
            <ProfileChip profile={choice.profile} />
          </span>
        </>
      );
    }
    case ChoiceKind.TaggedSearch: {
      return (
        <>
          <RowTile icon={logoOf(choice.engine)} />
          <span className={rowNameStyles}>
            <span className={rowVerbStyles}>Search for</span> {choice.query}{" "}
            <span className={rowVerbStyles}>on</span> {nameOf(choice.engine)}
            <InWhere choice={choice} />
          </span>
        </>
      );
    }
    case ChoiceKind.TaggedSite: {
      return (
        <>
          <RowTile icon={logoOf(choice.engine)} />
          <span className={rowNameStyles}>
            <span className={rowVerbStyles}>Go to</span> {choice.path}{" "}
            <span className={rowVerbStyles}>on</span> {nameOf(choice.engine)}
            <InWhere choice={choice} />
          </span>
        </>
      );
    }
  }
};

/**
 * The end of a web row that opens in a profile, with the profile's chip, or
 * else in a private browser.
 */
const InWhere = ({
  choice,
}: {
  choice: { isPrivate: boolean; profile: BrowserProfile | undefined };
}) => {
  if (choice.profile === undefined) {
    return (
      choice.isPrivate && (
        <>
          {" "}
          <span className={rowVerbStyles}>in a private browser</span>
        </>
      )
    );
  } else {
    return (
      <>
        {" "}
        <span className={rowVerbStyles}>in</span>{" "}
        <ProfileChip profile={choice.profile} />
      </>
    );
  }
};

/** A path's row: the directory it is in, over its name. */
const FileChoice = ({ query, row }: { query: string; row: FileRow }) => (
  <>
    <RowTile icon={row.isDirectory ? FolderIcon : FileIcon} />
    <span className={rowTextStyles}>
      {row.directory !== undefined && (
        <span className={rowDirectoryStyles}>
          <Marked query={query} text={row.directory} />
        </span>
      )}
      <span className={rowNameStyles}>
        <Marked query={query} text={row.name} />
      </span>
    </span>
  </>
);

/** An open window's row: its title over what it is and where. */
const WindowChoice = ({
  query,
  window,
}: {
  query: string;
  window: OpenWindow;
}) => (
  <>
    {/* Keyed on the icon, so a failed load doesn't stick to the next one. */}
    <WindowTile key={window.icon} window={window} />
    <span className={rowTextStyles} {...privateMark(window.isPrivate)}>
      <span className={rowNameStyles}>
        {/* Under `!t` every row switches, so none says so. */}
        {!offersPages(query) && (
          <>
            <span className={rowVerbStyles}>Switch to</span>{" "}
          </>
        )}
        <Marked query={query} text={window.title} />
      </span>{" "}
      <span className={rowDirectoryStyles}>
        {window.isPrivate && "Private · "}
        {window.source !== undefined && (
          <>
            <Marked query={query} text={window.source} />
            {" · "}
          </>
        )}
        {`Workspace ${window.workspace}`}
      </span>
    </span>
  </>
);

/** A window's icon, or its glyph if it has none or the icon fails to load. */
const WindowTile = ({ window }: { window: OpenWindow }) => {
  const [failed, setFailed] = useState(false);
  return window.icon === undefined || failed ? (
    <RowTile icon={windowGlyphOf(window)} />
  ) : (
    <span {...privateMark(window.isPrivate)}>
      <LogoTile
        onError={() => {
          setFailed(true);
        }}
        picture={window.icon}
      />
    </span>
  );
};

/**
 * Marks what names a private window: `data-domicile-private`, which an agent's
 * screenshot blacks out. See `docs/AGENTS.md`.
 */
const privateMark = (isPrivate: boolean) =>
  isPrivate ? { "data-domicile-private": "" } : {};

/** The glyph of a window with no icon. */
const windowGlyphOf = (window: OpenWindow): typeof FileIcon => {
  if (window.isPrivate) {
    return DetectiveIcon;
  } else {
    return window.isPage ? GlobeSimpleIcon : AppWindowIcon;
  }
};

/** An application's icon, or a generic glyph if none was found. */
const AppTile = ({ icon }: { icon: string | undefined }) =>
  icon === undefined ? (
    <RowTile icon={AppWindowIcon} />
  ) : (
    <LogoTile picture={icon} />
  );

/**
 * A bookmark's icon: the learned one, else the one its site names, else a
 * bookmark glyph. Falls back to the site's if the learned icon fails to load
 * (e.g. after the user signs out).
 */
const BookmarkTile = ({
  found,
  learned,
}: {
  found: string | undefined;
  learned: string | undefined;
}) => {
  const [failed, setFailed] = useState(false);
  const picture = failed || learned === undefined ? found : learned;
  return picture === undefined ? (
    <RowTile icon={BookmarkSimpleIcon} />
  ) : (
    <LogoTile
      onError={
        picture === learned
          ? () => {
              setFailed(true);
            }
          : undefined
      }
      picture={picture}
    />
  );
};

/**
 * The preview pane's content. Never blank, since that looks broken; with no
 * row highlighted it shows a hint.
 */
const PreviewOf = ({
  choice,
  glances,
  onLearn,
  preview,
}: {
  choice: Choice | undefined;
  glances: ReadonlyMap<string, AppGlance>;
  onLearn: Learn;
  preview: Preview;
}) =>
  choice === undefined ? (
    <Placeholder
      icon={MagnifyingGlassIcon}
      note="Type to find an app, a file, a site or a search"
      title="Nothing selected"
    />
  ) : (
    <ChoicePreview
      choice={choice}
      glances={glances}
      onLearn={onLearn}
      preview={preview}
    />
  );

/**
 * An application's glance, else its preview image, else its name, comment
 * and command. The command tells apart entries with the same name.
 */
const AppPreview = ({
  entry,
  glance,
}: {
  entry: DesktopEntry;
  glance: AppGlance | undefined;
}) => {
  if (glance !== undefined) {
    return (
      <AppGlancePreview
        glance={glance}
        icon={entry.icon}
        name={entry.name}
        picture={<AppWindowIcon size={32} weight="thin" />}
      />
    );
  } else if (entry.preview === undefined) {
    return <AppCard entry={entry} />;
  } else {
    return <img alt={entry.name} className={mediaStyles} src={entry.preview} />;
  }
};

/** An application's name, comment and command. */
const AppCard = ({ entry }: { entry: DesktopEntry }) => (
  <Placeholder
    icon={AppWindowIcon}
    note={
      <span className={appNoteStyles}>
        {entry.comment !== "" && <span>{entry.comment}</span>}
        <code className={commandStyles}>{entry.command.join(" ")}</code>
      </span>
    }
    picture={entry.icon}
    title={entry.name}
  />
);

/** A file's name and kind, with `note` explaining why there is no preview. */
const NamedFile = ({ note, row }: { note?: string; row: FileRow }) => (
  <Placeholder
    icon={row.isDirectory ? FolderIcon : FileIcon}
    note={note}
    title={row.name}
  />
);

/**
 * A large glyph (or small `picture`) over a title and a note, for a pane with
 * no full preview.
 */
const Placeholder = ({
  icon: Icon,
  note,
  picture,
  title,
}: {
  icon: typeof FileIcon;
  note?: ReactNode;
  picture?: string | undefined;
  title: string;
}) => (
  <div className={placeholderStyles}>
    {/* Keyed as a window's tile is. */}
    <PlaceholderPicture icon={Icon} key={picture} picture={picture} />
    <span className={placeholderTitleStyles}>{title}</span>
    {note !== undefined && (
      <span className={placeholderNoteStyles}>{note}</span>
    )}
  </div>
);

/** `picture`, or `icon` if there is none or it fails to load. */
const PlaceholderPicture = ({
  icon: Icon,
  picture,
}: {
  icon: typeof FileIcon;
  picture: string | undefined;
}) => {
  const [failed, setFailed] = useState(false);
  return picture === undefined || failed ? (
    <Icon size={EMPTY_ICON_SIZE} weight="thin" />
  ) : (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: `error` is the picture failing to load, not something a person does to it
    <img
      alt=""
      className={placeholderPictureStyles}
      onError={() => {
        setFailed(true);
      }}
      src={picture}
    />
  );
};

/**
 * The preview of the highlighted row.
 *
 * - A site loads in a `<webview>` in its row's profile, or the default
 *   profile's with none. A bookmark loads in its own profile.
 *   `keepKeyboardIn` takes back focus from it.
 * - Images, videos, PDFs and songs load from `domicile://home/`. Song tags
 *   are read through the system calls.
 * - Other files show what `previewFile` reads of them.
 */
const ChoicePreview = ({
  choice,
  glances,
  onLearn,
  preview,
}: {
  choice: Choice;
  glances: ReadonlyMap<string, AppGlance>;
  onLearn: Learn;
  preview: Preview;
}) => {
  switch (choice.kind) {
    // The row already has everything to show.
    case ChoiceKind.App: {
      return (
        <AppPreview
          entry={choice.entry}
          glance={glances.get(choice.entry.id)}
        />
      );
    }
    case ChoiceKind.File: {
      // Keyed on the path, so state (a failed image, a playing song) resets
      // per row.
      return (
        <FileChoicePreview
          key={choice.row.path}
          preview={preview}
          row={choice.row}
        />
      );
    }
    case ChoiceKind.Bookmark: {
      // Keyed on the URL, so each bookmark gets its own guest and icons don't
      // leak between them.
      return (
        <BookmarkPreview
          // Keyed on the profile too: a view reads it once.
          key={`${choice.profile ?? ""} ${choice.url}`}
          onLearn={onLearn}
          profile={choice.profile}
          url={choice.url}
        />
      );
    }
    case ChoiceKind.Tag: {
      return (
        <Placeholder
          icon={tagLogoOf(choice.engine)}
          note={`Add ${choice.tag} anywhere in what you type to ${tagUseOf(choice.engine)}. Press Enter or Tab to add it.`}
          title={tagDoesOf(choice.engine)}
        />
      );
    }
    case ChoiceKind.PagesTag: {
      return (
        <Placeholder
          icon={TabsIcon}
          note={`Add ${choice.tag} anywhere in what you type to find only the pages you have open. Press Enter or Tab to add it.`}
          title={PAGES_TAG_DOES}
        />
      );
    }
    case ChoiceKind.ProfileTag: {
      return (
        <Placeholder
          icon={profileIconOf(choice.profile)}
          note={`Add ${choice.tag} anywhere in what you type to open sites and searches in ${choice.profile.name}, signed in as it is. Press Enter or Tab to add it.`}
          title={`Open in ${choice.profile.name}`}
        />
      );
    }
    case ChoiceKind.Site:
    case ChoiceKind.Search:
    case ChoiceKind.TaggedSearch:
    case ChoiceKind.TaggedSite: {
      // In the row's profile, or the default one; `private` for a private
      // row whose profile the desk has not listed yet. Keyed on both, since
      // a view reads them once, as it enters the document.
      return (
        <webview
          className={viewStyles}
          key={`${choice.profile?.id ?? ""} ${String(choice.isPrivate)}`}
          private={
            choice.isPrivate && choice.profile === undefined ? "" : undefined
          }
          profile={choice.profile?.id}
          src={choice.url}
          title={choice.url}
        />
      );
    }
    case ChoiceKind.Window: {
      return (
        <div
          className={windowPreviewStyles}
          {...privateMark(choice.window.isPrivate)}
        >
          <Placeholder
            icon={windowGlyphOf(choice.window)}
            note={`On workspace ${choice.window.workspace}. Press Enter to switch to it.`}
            picture={choice.window.icon}
            title={choice.window.title}
          />
        </div>
      );
    }
  }
};

/**
 * A bookmark's page. Loads with the user's sign-in, so it can learn icons the
 * compositor's anonymous lookup can't see.
 */
const BookmarkPreview = ({
  onLearn,
  profile,
  url,
}: {
  onLearn: Learn;
  /** The browser profile the bookmark opens in, so the preview is signed in as it will be. */
  profile: string | undefined;
  url: string;
}) => {
  // `null` because React passes it to a callback ref on unmount.
  const [view, setView] = useState<HTMLWebViewElement | null>(null);

  useEffect(() => {
    if (view === null) {
      return undefined;
    } else {
      // Only learn from the bookmark's own origin. A sign-in redirect or a
      // followed link would give another site's icon.
      const heard = () => {
        if (view.favicon !== "" && sameOrigin(view.url, url)) {
          onLearn(url, view.favicon);
        }
      };
      view.addEventListener(WEBVIEW_FAVICON_CHANGE_EVENT, heard);
      return () => {
        view.removeEventListener(WEBVIEW_FAVICON_CHANGE_EVENT, heard);
      };
    }
  }, [onLearn, url, view]);

  // `profile` is read as the view enters the document, so it is on the first
  // render, before `src`.
  return (
    <webview
      className={viewStyles}
      profile={profile}
      ref={setView}
      src={url}
      title={url}
    />
  );
};

/** Whether `a` and `b` are valid URLs with the same origin. */
const sameOrigin = (a: string, b: string) =>
  URL.canParse(a) && URL.canParse(b) && new URL(a).origin === new URL(b).origin;

/** A file's preview, by media kind. */
const FileChoicePreview = ({
  preview,
  row,
}: {
  preview: Preview;
  row: FileRow;
}) => {
  const media = mediaIn(row);
  switch (media) {
    case undefined: {
      return <FilePreviewPane preview={preview} row={row} />;
    }
    case MediaKind.Audio: {
      return <SongPane preview={preview} row={row} />;
    }
    case MediaKind.Image:
    case MediaKind.Video:
    case MediaKind.Pdf: {
      return <MediaPreview kind={media} row={row} />;
    }
  }
};

/**
 * A media file loaded from the engine, or a "cannot preview" placeholder if it
 * fails to load (the extension is only a guess).
 */
const MediaPreview = ({
  kind,
  row,
}: {
  kind: Exclude<MediaKind, MediaKind.Audio>;
  row: FileRow;
}) => {
  const [failed, setFailed] = useState(false);
  const url = homeUrl(row.path);
  const fail = () => {
    setFailed(true);
  };
  if (failed) {
    return <CannotPreview row={row} />;
  } else {
    switch (kind) {
      case MediaKind.Image: {
        return (
          // biome-ignore lint/a11y/noNoninteractiveElementInteractions: `error` is the image failing to load, not something a person does to it
          <img
            alt={row.name}
            className={mediaStyles}
            onError={fail}
            src={url}
          />
        );
      }
      case MediaKind.Video: {
        return <VideoPreview name={row.name} onError={fail} url={url} />;
      }
      case MediaKind.Pdf: {
        // PDF viewer parameters: hide the toolbar and sidebar in a small pane.
        return (
          <iframe
            className={viewStyles}
            src={`${url}#toolbar=0&navpanes=0`}
            title={row.name}
          />
        );
      }
    }
  }
};

/** Placeholder for a file that can't be previewed. */
const CannotPreview = ({ row }: { row: FileRow }) => (
  <Placeholder
    icon={BinaryIcon}
    note="No preview for this file"
    title={row.name}
  />
);

/**
 * The media kind of `row`, or `undefined` if `previewFile` previews it. Only
 * paths under home (all the engine serves), and never directories.
 */
const mediaIn = (row: FileRow): MediaKind | undefined =>
  row.isDirectory || row.path.startsWith("/") ? undefined : mediaOf(row.path);

/**
 * A song played by the engine, with its tags. Shown even if they can't be
 * read, since the engine may still play it.
 */
const SongPane = ({ preview, row }: { preview: Preview; row: FileRow }) => {
  const shown = usePreview(preview, row.path);
  return shown === undefined ? (
    <NamedFile row={row} />
  ) : (
    <AudioPreview
      row={row}
      tags={shown.kind === FilePreviewKind.Audio ? shown.tags : undefined}
    />
  );
};

/** A path's preview, by kind. */
const FilePreviewPane = ({
  preview,
  row,
}: {
  preview: Preview;
  row: FileRow;
}) => {
  const shown = usePreview(preview, row.path);
  switch (shown?.kind) {
    // Not read yet: show the name.
    case undefined: {
      return <NamedFile row={row} />;
    }
    case FilePreviewKind.Text: {
      return <TextPreview path={row.path} text={shown.text} />;
    }
    case FilePreviewKind.Directory: {
      // Say the folder is empty, since a blank pane looks like loading.
      return shown.entries.length === 0 ? (
        <Placeholder
          icon={FolderDashedIcon}
          note="Empty folder"
          title={row.name}
        />
      ) : (
        <FolderPreview entries={shown.entries} holds={shown.holds} row={row} />
      );
    }
    case FilePreviewKind.Audio: {
      return <AudioPreview row={row} tags={shown.tags} />;
    }
    case FilePreviewKind.Binary: {
      return <CannotPreview row={row} />;
    }
    case FilePreviewKind.Unreadable: {
      return (
        <Placeholder
          icon={FileXIcon}
          note="This file can't be read"
          title={row.name}
        />
      );
    }
  }
};

/**
 * A notice that the home index is still building.
 *
 * `role="status"` so screen readers announce it.
 */
const StillIndexing = () => (
  <p className={indexingStyles} role="status">
    <span className={spinnerStyles}>
      <CircleNotchIcon size={ICON_SIZE} />
    </span>
    Still finding your files
  </p>
);

/** A stable key for a row across renders. */
const keyOf = (choice: Choice): string => {
  switch (choice.kind) {
    case ChoiceKind.App: {
      return `app:${choice.entry.id}`;
    }
    case ChoiceKind.Bookmark: {
      return `bookmark:${choice.name}:${choice.url}`;
    }
    case ChoiceKind.File: {
      return `file:${choice.row.path}`;
    }
    // Include the URL, so a changed search is a new row for the preview, and
    // privacy, since a private row sits beside its ordinary one.
    case ChoiceKind.Site: {
      return `site:${whereOf(choice)}:${choice.url}`;
    }
    case ChoiceKind.Search: {
      return `search:${whereOf(choice)}:${choice.url}`;
    }
    case ChoiceKind.Tag:
    case ChoiceKind.PagesTag:
    case ChoiceKind.ProfileTag: {
      return `tag:${choice.tag}`;
    }
    case ChoiceKind.TaggedSearch: {
      return `tagged:${whereOf(choice)}:${choice.url}`;
    }
    case ChoiceKind.TaggedSite: {
      return `tagged-site:${whereOf(choice)}:${choice.url}`;
    }
    case ChoiceKind.Window: {
      return `window:${choice.window.id}`;
    }
  }
};

/** Where a web row opens: its profile's id, or `private` or `ordinary`. */
const whereOf = (choice: {
  isPrivate: boolean;
  profile: BrowserProfile | undefined;
}): string => {
  if (choice.profile === undefined) {
    return choice.isPrivate ? "private" : "ordinary";
  } else {
    return `profile-${choice.profile.id}`;
  }
};

/** The logo of a tagged search's site. Images and Maps use Google's. */
const logoOf = (engine: Engine): typeof FileIcon => {
  switch (engine) {
    case Engine.GitHub: {
      return GithubLogoIcon;
    }
    case Engine.Google:
    case Engine.GoogleImages:
    case Engine.GoogleMaps: {
      return GoogleLogoIcon;
    }
    case Engine.Wikipedia: {
      return WikipediaLogoIcon;
    }
    case Engine.YouTube: {
      return YoutubeLogoIcon;
    }
  }
};

const nameOf = (engine: Engine): string => {
  switch (engine) {
    case Engine.GitHub: {
      return "GitHub";
    }
    case Engine.Google: {
      return "Google";
    }
    case Engine.GoogleImages: {
      return "Google Images";
    }
    case Engine.GoogleMaps: {
      return "Google Maps";
    }
    case Engine.Wikipedia: {
      return "Wikipedia";
    }
    case Engine.YouTube: {
      return "YouTube";
    }
  }
};

/** A profile tag's glyph: the private browser's for a private profile. */
const profileIconOf = (profile: BrowserProfile): typeof FileIcon =>
  profile.isPrivate ? DetectiveIcon : UserCircleIcon;

/** A tag row's glyph: its site's logo, or the private browser's. */
const tagLogoOf = (engine: Engine | undefined): typeof FileIcon =>
  engine === undefined ? DetectiveIcon : logoOf(engine);

/** What a tag does, as its row says it. */
const tagDoesOf = (engine: Engine | undefined): string =>
  engine === undefined
    ? "Open in a private browser"
    : `Search ${nameOf(engine)}`;

/** What adding a tag does, for its preview. */
const tagUseOf = (engine: Engine | undefined): string => {
  if (engine === undefined) {
    return "open sites and searches in a private browser";
  } else {
    return engine === Engine.Google
      ? "search Google and skip the other matches"
      : `search ${nameOf(engine)} instead of Google`;
  }
};

// The search box is the panel's header, set off by a line under it.
const searchStyles = css({
  borderBlockEnd: "1px solid {colors.fillSelected}",
  // Up into the popup's top padding, which is sized for a title.
  marginBlockStart: -3,
  marginInline: -5,
  paddingBlockEnd: 2,
  paddingInline: 3,
});

const panelStyles = vstack({
  alignItems: "stretch",
  gap: 3,
});

// Rows and preview side by side; the preview gets more width.
const splitStyles = css({
  display: "grid",
  gap: 3,
  gridTemplateColumns: "minmax(0, 2fr) minmax(0, 3fr)",
});

// A fixed height, not a maximum, so the panel doesn't resize with the results
// (see the call site). Short enough to leave the backdrop visible.
const resultsStyles = css({
  // A slightly different background marks the empty space as part of the
  // list.
  backgroundColor: "fillSubtle",
  // Relative to the dialog's screen, not the page, which spans every monitor.
  // Leaves room for the box and top offset on any monitor.
  blockSize: "60cqh",
  borderRadius: "md",
  overflowY: "auto",
  padding: 1,
  // Thin, since the list is scrolled by keyboard; it only signals more rows.
  scrollbarColor: "{colors.border} transparent",
  scrollbarWidth: "thin",
  // Keeps a row scrolled by `keepInView` off the edge.
  scrollPaddingBlock: 1,
});

// Matches the results list's background and height. Sets `color` explicitly,
// since the document default is unreadable on the glass surface.
const previewStyles = css({
  backgroundColor: "fillSubtle",
  blockSize: "60cqh",
  borderRadius: "md",
  color: "foreground",
  overflowY: "auto",
  scrollbarColor: "{colors.border} transparent",
  scrollbarWidth: "thin",
});

// The pane's height, for the placeholder inside to center in.
const windowPreviewStyles = css({
  blockSize: "100%",
});

// Fit within the pane, uncropped.
const mediaStyles = css({
  blockSize: "100%",
  display: "block",
  inlineSize: "100%",
  objectFit: "contain",
});

// Centered, muted glyph and text for a pane with no preview.
const placeholderStyles = vstack({
  blockSize: "100%",
  color: "muted",
  gap: 2,
  justifyContent: "center",
  padding: 6,
  textAlign: "center",
});

// Scale an application icon to the glyph's size.
const placeholderPictureStyles = css({
  blockSize: 16,
  inlineSize: 16,
  objectFit: "contain",
});

const placeholderTitleStyles = css({
  color: "foreground",
  fontSize: "md",
  maxInlineSize: "100%",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const placeholderNoteStyles = css({
  fontSize: "sm",
});

const appNoteStyles = vstack({
  gap: 2,
});

// Break anywhere, since paths have no spaces to wrap at.
const commandStyles = css({
  color: "textFaint",
  fontFamily: "mono",
  wordBreak: "break-all",
});

const viewStyles = css({
  blockSize: "100%",
  border: "none",
  display: "block",
  inlineSize: "100%",
});

// Two lines, such as a directory over a name, each truncating independently.
const rowTextStyles = css({
  display: "flex",
  flex: "1 1 auto",
  flexDirection: "column",
  minInlineSize: 0,
});

const rowNameStyles = css({
  fontSize: "md",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

// The action word on site, search and window rows, muted.
const rowVerbStyles = css({
  color: "muted",
});

// Smaller and muted, since it only tells apart rows with the same name.
const rowDirectoryStyles = css({
  color: "muted",
  fontSize: "xs",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

// Tabular figures, so the count doesn't shift as it changes.
const countStyles = css({
  color: "muted",
  fontSize: "xs",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
});

// Same inset as a row, so the glyph aligns with the row tiles.
const indexingStyles = hstack({
  color: "muted",
  fontSize: "xs",
  gap: 1.5,
  margin: 0,
  paddingBlock: 1.5,
  paddingInline: 2,
});

// Spins the wrapper rather than the Phosphor icon, which this file styles
// through its container. Stops under `prefers-reduced-motion`; the text
// already says what is happening.
const spinnerStyles = css({
  _motionReduce: { animationName: "none" },
  alignItems: "center",
  animation: "spin {durations.spin} {easings.linear} infinite",
  color: "accent",
  display: "inline-flex",
  flexShrink: 0,
});
