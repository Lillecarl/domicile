import type { Result } from "@cprussin/option-result";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import {
  createToastManager,
  TextToaster,
  Toaster,
} from "@domicile-desktop/sdk-component-library/Toaster";
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/ssr/ArrowLeft";
import type { ComponentType, Dispatch, ReactNode, SetStateAction } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { css } from "../styled-system/css";
import { grid, vstack } from "../styled-system/patterns";
import type { Drafts } from "./CodeEditor";
import { valueAt } from "./config-document";
import type { ConfigEditor, OptionsPageProps, Report } from "./config-editor";
import type { ConfigState } from "./config-state";
import {
  ConfigKind,
  configState,
  readConfig,
  whyReadOnly,
} from "./config-state";
import type { Extensions } from "./extensions";
import { FoundSetting } from "./found-setting";
import { fillScreen, leaveFullscreen } from "./fullscreen";
import type {
  ConfigOverride,
  SettingsFiles,
  SettingsHost,
  Target,
} from "./host";
import { Notice } from "./Notice";
import { Page } from "./Page";
import type { Place } from "./pages";
import {
  namesSetup,
  PAGE_IDS,
  PAGES,
  PageId,
  placeAddressed,
  placeNamed,
  unknownPage,
} from "./pages";
import { AdvancedPage } from "./pages/AdvancedPage";
import { AgentsPage } from "./pages/AgentsPage";
import { AppearancePage } from "./pages/AppearancePage";
import { AppsPage } from "./pages/AppsPage";
import { DisplaysPage } from "./pages/DisplaysPage";
import { ExtensionsPage } from "./pages/ExtensionsPage";
import { FlagsPage } from "./pages/FlagsPage";
import { KeyboardPage } from "./pages/KeyboardPage";
import { PermissionsPage } from "./pages/PermissionsPage";
import { PointerPage } from "./pages/PointerPage";
import { PowerPage } from "./pages/PowerPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { ProfilesPage } from "./pages/ProfilesPage";
import { ShellPage } from "./pages/ShellPage";
import { SiteDataPage } from "./pages/SiteDataPage";
import { SearchResults } from "./SearchResults";
import { ShellOptionGroups } from "./ShellOptionGroups";
import { Shortcuts } from "./Shortcuts";
import { Sidebar } from "./Sidebar";
import { Setup } from "./setup/Setup";
import type { OptionGroup } from "./shell-options";
import {
  groupsIn,
  groupsOn,
  optionsIn,
  readDeclaration,
} from "./shell-options";
import type { TemporaryChanges } from "./temporary-changes";
import {
  TemporaryChangesProvider,
  useConfigOverrides,
  withOverrides,
} from "./temporary-changes";
import { useFocusAcrossPages } from "./useFocusAcrossPages";
import { useSettingsFiles } from "./useSettingsFiles";
import { writtenOver } from "./written-over";

/** How long a toast stays. */
const TOAST_MS = 6000;

type Props = {
  host: SettingsHost;
  extensions: Extensions;
  /** The time now, in epoch milliseconds. */
  clock?: () => number;
  /** Closes the app's window. */
  onClose?: () => void;
};

/** Where setup was opened from. */
enum SetupFrom {
  Address,
  Settings,
}

/** What is open: a place, and the setting on it that a search found. */
export type Opened = Place & {
  setting: string | undefined;
};

/**
 * The Settings app: the sidebar, and the page it picks or what its search
 * finds. In a narrow window the two take turns, but for the search field,
 * which stays over what it finds.
 */
export const App = ({
  clock = Date.now,
  extensions,
  host,
  onClose = closeWindow,
}: Props) => {
  // The desktop opens the app on setup for someone new; Settings opens it over
  // the page it is on.
  const [setup, setSetup] = useState<SetupFrom | undefined>(() =>
    namesSetup({ hash: location.hash, pathname: location.pathname })
      ? SetupFrom.Address
      : undefined,
  );
  const leaveSetup = useCallback(() => {
    if (setup === SetupFrom.Address) {
      onClose();
    } else {
      leaveFullscreen();
      setSetup(undefined);
    }
  }, [setup, onClose]);
  const [toasts] = useState(createToastManager);
  // On the page its address names, by its hash or else its path, and on
  // another when the hash changes to name it.
  const [opened, setOpened] = useState<Opened | undefined>(() => {
    const place = placeAddressed({
      hash: location.hash,
      pathname: location.pathname,
    });
    return place === undefined ? undefined : { ...place, setting: undefined };
  });
  const page = opened?.page ?? PageId.Appearance;
  const layout = useFocusAcrossPages(opened);
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const openPlace = useCallback((place: Place, setting?: string) => {
    setOpened({ ...place, setting });
    setQuery("");
  }, []);
  const openList = () => {
    setOpened(undefined);
    setQuery("");
  };
  const open = useCallback(
    (next: PageId, setting?: string) => {
      openPlace({ page: next }, setting);
    },
    [openPlace],
  );
  useEffect(() => {
    const sayUnknown = () => {
      const name = unknownPage(location.hash);
      if (name !== undefined) {
        toasts.add({
          // The next one takes its place.
          id: "unknown-page",
          timeout: TOAST_MS,
          title: `Settings has no page called “${name}”`,
          type: "danger",
        });
      }
    };
    const follow = () => {
      const named = placeNamed(location.hash);
      if (named === undefined) {
        sayUnknown();
      } else {
        openPlace(named);
      }
    };
    sayUnknown();
    addEventListener("hashchange", follow);
    return () => {
      removeEventListener("hashchange", follow);
    };
  }, [openPlace, toasts]);
  useEffect(() => {
    document.title = setup === undefined ? "Settings" : "Welcome";
  }, [setup]);
  // The code editors' unsaved edits, kept while another page is shown.
  const [drafts, setDrafts] = useState<Drafts>({});
  const { failure, files, write } = useSettingsFiles(host);
  const overrides = useConfigOverrides(host);
  const unreachable: unknown = failure ?? overrides.failure;

  const report: Report = useCallback(
    (title) => (cause) => {
      toasts.add({
        description: cause instanceof Error ? cause.message : String(cause),
        timeout: TOAST_MS,
        title,
        type: "danger",
      });
    },
    [toasts],
  );

  const state = useMemo(
    () => (files === undefined ? undefined : configState(files)),
    [files],
  );
  const editor = useMemo(
    () =>
      state === undefined
        ? undefined
        : editorFor(state, write, overrides, report),
    [state, write, overrides, report],
  );
  const declared = useMemo(
    () =>
      files?.options === undefined
        ? undefined
        : readDeclaration(files.options).map((read) => groupsIn(read)),
    [files],
  );
  // Desktop options says why, where they can't be read.
  const groups = declared?.unwrapOr([]) ?? [];
  const moreOptions =
    declared?.match({
      Err: () => true,
      Ok: (read) => groupsOn(read, PageId.Shell).length > 0,
    }) ?? false;
  // A writable config shows them too: the shell's theme toggle and the
  // tray make them whatever the config is.
  const changes: TemporaryChanges | undefined =
    state === undefined ||
    state.kind === ConfigKind.Unreadable ||
    editor === undefined
      ? undefined
      : {
          overrides: overrides.overrides,
          reset: overrides.reset,
          sections: [
            ...PAGES[page].sections,
            ...groupsOn(groups, page).flatMap((group) =>
              group.options.map(({ path }) => path),
            ),
          ],
          setForNow: (path, value) =>
            overrides.set(path, value, valueAt(state.document, path)),
          temporary: editor.temporary,
        };

  if (setup !== undefined) {
    return (
      <Toaster.Provider toastManager={toasts}>
        {/* Nothing asks before the config says what is set already. */}
        {state !== undefined && (
          <Setup
            editor={editor}
            firstLogin={setup === SetupFrom.Address}
            host={host}
            onLeave={leaveSetup}
          />
        )}
        <TextToaster label="Notifications" />
      </Toaster.Provider>
    );
  }

  return (
    <Toaster.Provider toastManager={toasts}>
      <div className={windowStyles}>
        <div
          className={layoutStyles}
          data-searching={searching ? "" : undefined}
          ref={layout}
        >
          <div
            className={paneStyles}
            data-away={opened === undefined || searching ? undefined : ""}
          >
            <Sidebar
              onPage={open}
              onQuery={setQuery}
              onReveal={openList}
              page={searching ? undefined : page}
              query={query}
            />
          </div>
          <main
            className={mainStyles}
            data-away={opened === undefined && !searching ? "" : undefined}
            // So each page opens at its top.
            key={searching ? "search" : page}
          >
            <div className={homeStyles}>
              <Button
                beforeIcon={<ArrowLeftIcon size={14} />}
                onClick={openList}
                size="sm"
                variant="ghost"
              >
                All settings
              </Button>
            </div>
            {unreachable !== undefined && (
              <div className={failureStyles}>
                <Notice tone="danger">
                  Couldn't reach the desktop's settings:{" "}
                  {unreachable instanceof Error
                    ? unreachable.message
                    : String(unreachable)}
                </Notice>
              </div>
            )}
            {searching ? (
              <SearchResults
                onOpen={open}
                options={optionsIn(groups)}
                pages={PAGE_IDS.filter(
                  (id) => id !== PageId.Shell || moreOptions,
                )}
                query={query}
              />
            ) : (
              <TemporaryChangesProvider changes={changes}>
                <FoundSetting.Provider value={opened?.setting}>
                  <PageContent
                    clock={clock}
                    declared={declared}
                    drafts={drafts}
                    editor={editor}
                    extensions={extensions}
                    files={files}
                    flag={opened?.flag}
                    host={host}
                    moreOptions={moreOptions}
                    onDrafts={setDrafts}
                    onPage={open}
                    onSetup={() => {
                      fillScreen();
                      setSetup(SetupFrom.Settings);
                    }}
                    onWrite={write}
                    page={page}
                    report={report}
                    state={state}
                  />
                </FoundSetting.Provider>
              </TemporaryChangesProvider>
            )}
          </main>
        </div>
        <TextToaster label="Notifications" />
      </div>
    </Toaster.Provider>
  );
};

type PageContentProps = {
  page: PageId;
  /** The flag to open the Flags page on, if any. */
  flag: string | undefined;
  host: SettingsHost;
  extensions: Extensions;
  files: SettingsFiles | undefined;
  state: ConfigState | undefined;
  editor: ConfigEditor | undefined;
  /** The options the shell declares, or why they can't be read. */
  declared: Result<OptionGroup[], string> | undefined;
  /** Whether any of them name no page, so Desktop options has them. */
  moreOptions: boolean;
  onWrite: (file: Target, text: string) => Promise<void>;
  report: Report;
  /** The code editors' unsaved edits. */
  drafts: Drafts;
  onDrafts: Dispatch<SetStateAction<Drafts>>;
  /** Opens another page. */
  onPage: (page: PageId) => void;
  /** Runs setup again. */
  onSetup: () => void;
  /** The time now, in epoch milliseconds. */
  clock: () => number;
};

/** The page `page` names. */
const PageContent = ({
  clock,
  declared,
  drafts,
  editor,
  extensions,
  files,
  flag,
  host,
  moreOptions,
  onDrafts,
  onPage,
  onSetup,
  onWrite,
  page,
  report,
  state,
}: PageContentProps) => {
  const { parent, title } = PAGES[page];
  const named = { title };
  const opened = {
    onBack: () => {
      onPage(parent ?? page);
    },
    title,
  };
  // A page of config settings, or its notice when the config can't be read.
  const configPageOf = (content: (editor: ConfigEditor) => ReactNode) =>
    editor === undefined ? (
      <Page
        {...named}
        readOnly={state === undefined ? undefined : whyReadOnly(state)}
      />
    ) : (
      content(editor)
    );
  // What every page that shell options can join takes.
  const withOptions = (ready: ConfigEditor): OptionsPageProps => ({
    ...named,
    editor: ready,
    shellOptions: (
      <ShellOptionGroups
        editor={ready}
        groups={groupsOn(declared?.unwrapOr([]) ?? [], page)}
      />
    ),
  });
  const configPage = (Content: ComponentType<OptionsPageProps>) =>
    configPageOf((ready) => <Content {...withOptions(ready)} />);
  switch (page) {
    case PageId.Extensions:
      return (
        <ExtensionsPage
          {...named}
          editor={editor}
          extensions={extensions}
          host={host}
          onChooseProfiles={() => {
            onPage(PageId.Profiles);
          }}
          readOnly={state === undefined ? undefined : whyReadOnly(state)}
          report={report}
        />
      );
    case PageId.Profiles:
      return (
        <ProfilesPage
          {...named}
          editor={editor}
          extensions={extensions}
          host={host}
          readOnly={state === undefined ? undefined : whyReadOnly(state)}
          report={report}
        />
      );
    case PageId.Permissions:
      return (
        <PermissionsPage
          {...opened}
          extensions={extensions}
          host={host}
          report={report}
        />
      );
    case PageId.SiteData:
      return <SiteDataPage {...opened} host={host} report={report} />;
    case PageId.Flags:
      return (
        <FlagsPage
          {...opened}
          host={host}
          key={flag}
          linked={flag}
          report={report}
        />
      );
    case PageId.Agents:
      return (
        <AgentsPage
          {...named}
          clock={clock}
          editor={editor}
          host={host}
          report={report}
        />
      );
    case PageId.Advanced:
      return (
        <AdvancedPage
          {...named}
          drafts={drafts}
          files={files}
          host={host}
          onDrafts={onDrafts}
          onPage={onPage}
          onSetup={onSetup}
          onWrite={onWrite}
          report={report}
        />
      );
    case PageId.Appearance:
      return configPageOf((ready) => (
        <AppearancePage
          {...withOptions(ready)}
          host={host}
          moreOptions={moreOptions}
          onPage={onPage}
          report={report}
        />
      ));
    case PageId.Keyboard: {
      // Listed whether or not the config can be read.
      const shortcuts = (
        <Shortcuts
          extensions={extensions}
          host={host}
          onChangeExtensions={() => {
            onPage(PageId.Extensions);
          }}
        />
      );
      return editor === undefined ? (
        <Page
          {...named}
          readOnly={state === undefined ? undefined : whyReadOnly(state)}
        >
          {shortcuts}
        </Page>
      ) : (
        <KeyboardPage {...withOptions(editor)}>{shortcuts}</KeyboardPage>
      );
    }
    case PageId.Pointer:
      return configPageOf((ready) => (
        <PointerPage {...withOptions(ready)} host={host} report={report} />
      ));
    case PageId.Displays:
      return configPageOf((ready) => (
        <DisplaysPage {...withOptions(ready)} host={host} report={report} />
      ));
    case PageId.Power:
      return configPage(PowerPage);
    case PageId.Privacy:
      return configPageOf((ready) => (
        <PrivacyPage
          {...named}
          editor={ready}
          host={host}
          onPage={onPage}
          report={report}
        />
      ));
    case PageId.Apps:
      return configPage(AppsPage);
    case PageId.Shell:
      return configPageOf((ready) => (
        <ShellPage {...opened} declared={declared} editor={ready} />
      ));
  }
};

const closeWindow = () => {
  window.close();
};

/**
 * The editor for a config the form can show, or `undefined` for one it
 * cannot read. A writable JSON config takes changes in the file, showing the
 * temporary changes others made over it until one is written; any other
 * takes them as temporary changes, laid over it until the desktop restarts.
 */
const editorFor = (
  state: ConfigState,
  write: (file: Target, text: string) => Promise<void>,
  overrides: Pick<
    ReturnType<typeof useConfigOverrides>,
    "overrides" | "reset" | "set"
  >,
  report: Report,
): ConfigEditor | undefined => {
  switch (state.kind) {
    case ConfigKind.Unreadable:
      return undefined;
    case ConfigKind.Json:
      return state.file.writable
        ? {
            ...changedEditor(state, overrides.overrides),
            readOnly: undefined,
            report,
            set: (path, value) => {
              const { ended, text } = writtenOver(
                state.document,
                overrides.overrides,
                path,
                value,
              );
              write("config", text)
                .then(() => {
                  if (ended.length > 0) {
                    overrides.reset(ended);
                  }
                })
                .catch(report("Couldn't change the setting"));
            },
            temporary: false,
          }
        : temporaryEditor(state, overrides, report);
    case ConfigKind.None:
    case ConfigKind.Module:
      return temporaryEditor(state, overrides, report);
  }
};

/** A config the form can read. */
type ReadableConfig = Exclude<ConfigState, { kind: ConfigKind.Unreadable }>;

/** An editor whose changes are temporary, laid over `state`'s config. */
const temporaryEditor = (
  state: ReadableConfig,
  {
    overrides,
    set,
  }: Pick<ReturnType<typeof useConfigOverrides>, "overrides" | "set">,
  report: Report,
): ConfigEditor => {
  return {
    ...changedEditor(state, overrides),
    readOnly: undefined,
    report,
    set: (path, value) => {
      set(path, value, valueAt(state.document, path)).catch(
        report("Couldn't change the setting"),
      );
    },
    temporary: true,
  };
};

/**
 * `document` with `overrides` laid over it, and the settings it makes. Where
 * together they make no valid config, `document` alone: the file changed
 * under them, and the desktop ends them once it reads it.
 */
const changedEditor = (
  { document, settings, systemKeyboard }: ReadableConfig,
  overrides: readonly ConfigOverride[],
): Pick<ConfigEditor, "document" | "settings" | "systemKeyboard"> =>
  readConfig(withOverrides(document, overrides), systemKeyboard).match({
    Err: () => ({ document, settings, systemKeyboard }),
    Ok: (read) => read,
  });

/** A window too narrow for the sidebar and a page beside it. */
const NARROW = "@container (max-width: 42rem)";

const windowStyles = css({
  backgroundColor: "page",
  blockSize: "100%",
  color: "foreground",
  containerType: "inline-size",
});

const layoutStyles = grid({
  [NARROW]: {
    // The field over what it finds.
    "&[data-searching]": { gridTemplateRows: "auto minmax(0, 1fr)" },
    gridTemplateColumns: "minmax(0, 1fr)",
  },
  blockSize: "100%",
  gap: 0,
  gridTemplateColumns: "{spacing.60} minmax(0, 1fr)",
  overflow: "hidden",
});

const paneStyles = css({
  [NARROW]: {
    "&[data-away]": { display: "none" },
    borderInlineEnd: "none",
  },
  borderInlineEnd: "1px solid {colors.divider}",
  minBlockSize: 0,
});

const mainStyles = css({
  [NARROW]: { "&[data-away]": { display: "none" } },
  overflowY: "auto",
});

// Only a narrow window needs a way back to the list.
const homeStyles = css({
  [NARROW]: { display: "block" },
  display: "none",
  paddingBlockStart: 3,
  paddingInline: 3,
});

const failureStyles = vstack({
  alignItems: "stretch",
  marginInline: "auto",
  maxInlineSize: 200,
  paddingBlockStart: 6,
  paddingInline: 8,
});
