import { Button } from "@domicile-desktop/sdk-component-library/Button";
import {
  createToastManager,
  TextToaster,
  Toaster,
} from "@domicile-desktop/sdk-component-library/Toaster";
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/ssr/ArrowLeft";
import type { ComponentType, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { css } from "../styled-system/css";
import { grid, vstack } from "../styled-system/patterns";
import type { ConfigDocument } from "./config-document";
import type { ConfigEditor, ConfigPageProps, Report } from "./config-editor";
import { readSettings } from "./config-schema";
import type { ConfigState } from "./config-state";
import { ConfigKind, configState, whyReadOnly } from "./config-state";
import type { Extensions } from "./extensions";
import { FoundSetting } from "./found-setting";
import type {
  ConfigOverride,
  SettingsFiles,
  SettingsHost,
  Target,
} from "./host";
import { Notice } from "./Notice";
import { Page } from "./Page";
import { PAGES, PageId, pageAddressed, pageNamed } from "./pages";
import { AdvancedPage } from "./pages/AdvancedPage";
import { AgentsPage } from "./pages/AgentsPage";
import { AppearancePage } from "./pages/AppearancePage";
import { AppsPage } from "./pages/AppsPage";
import { DisplaysPage } from "./pages/DisplaysPage";
import { ExtensionsPage } from "./pages/ExtensionsPage";
import { KeyboardPage } from "./pages/KeyboardPage";
import { PermissionsPage } from "./pages/PermissionsPage";
import { PowerPage } from "./pages/PowerPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { ProfilesPage } from "./pages/ProfilesPage";
import { ShellPage } from "./pages/ShellPage";
import { SiteDataPage } from "./pages/SiteDataPage";
import { SearchResults } from "./SearchResults";
import { Sidebar } from "./Sidebar";
import { optionsIn, readDeclaration } from "./shell-options";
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
};

/** What is open: a page, and the setting on it that a search found. */
export type Opened = {
  page: PageId;
  setting: string | undefined;
};

/**
 * The Settings app: the sidebar, and the page it picks or what its search
 * finds. In a narrow window the two take turns.
 */
export const App = ({ clock = Date.now, extensions, host }: Props) => {
  const [toasts] = useState(createToastManager);
  // On the page its address names, by its hash or else its path, and on
  // another when the hash changes to name it.
  const [opened, setOpened] = useState<Opened | undefined>(() => {
    const page = pageAddressed({
      hash: location.hash,
      pathname: location.pathname,
    });
    return page === undefined ? undefined : { page, setting: undefined };
  });
  const page = opened?.page ?? PageId.Appearance;
  const layout = useFocusAcrossPages(opened);
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const open = useCallback((next: PageId, setting?: string) => {
    setOpened({ page: next, setting });
    setQuery("");
  }, []);
  useEffect(() => {
    const follow = () => {
      const named = pageNamed(location.hash);
      if (named !== undefined) {
        open(named);
      }
    };
    addEventListener("hashchange", follow);
    return () => {
      removeEventListener("hashchange", follow);
    };
  }, [open]);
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
  const options = useMemo(
    () =>
      files?.options === undefined
        ? []
        : readDeclaration(files.options).match({
            // The page of the shell's options says why.
            Err: () => [],
            Ok: (declared) => optionsIn(declared),
          }),
    [files],
  );
  // A writable config shows them too: the shell's theme toggle and the
  // tray make them whatever the config is.
  const changes: TemporaryChanges | undefined =
    editor === undefined
      ? undefined
      : {
          overrides: overrides.overrides,
          reset: overrides.reset,
          sections: PAGES[page].sections,
          setForNow: overrides.set,
          temporary: editor.temporary,
        };

  return (
    <Toaster.Provider toastManager={toasts}>
      <div className={windowStyles}>
        <div className={layoutStyles} ref={layout}>
          <div
            className={paneStyles}
            data-away={opened === undefined ? undefined : ""}
          >
            <Sidebar
              onPage={open}
              onQuery={setQuery}
              page={searching ? undefined : page}
              query={query}
            />
          </div>
          <main
            className={mainStyles}
            data-away={opened === undefined && !searching ? "" : undefined}
          >
            <div className={homeStyles}>
              <Button
                beforeIcon={<ArrowLeftIcon size={14} />}
                onClick={() => {
                  setOpened(undefined);
                  setQuery("");
                }}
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
              <SearchResults onOpen={open} options={options} query={query} />
            ) : (
              <TemporaryChangesProvider changes={changes}>
                <FoundSetting.Provider value={opened?.setting}>
                  <PageContent
                    clock={clock}
                    editor={editor}
                    extensions={extensions}
                    files={files}
                    host={host}
                    onPage={open}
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
  host: SettingsHost;
  extensions: Extensions;
  files: SettingsFiles | undefined;
  state: ConfigState | undefined;
  editor: ConfigEditor | undefined;
  onWrite: (file: Target, text: string) => Promise<void>;
  report: Report;
  /** Opens another page. */
  onPage: (page: PageId) => void;
  /** The time now, in epoch milliseconds. */
  clock: () => number;
};

/** The page `page` names. */
const PageContent = ({
  clock,
  editor,
  extensions,
  files,
  host,
  onPage,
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
  const configPage = (Content: ComponentType<ConfigPageProps>) =>
    configPageOf((ready) => <Content {...named} editor={ready} />);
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
          files={files}
          host={host}
          onWrite={onWrite}
          report={report}
        />
      );
    case PageId.Appearance:
      return configPageOf((ready) => (
        <AppearancePage {...named} editor={ready} onPage={onPage} />
      ));
    case PageId.Keyboard:
      return configPage(KeyboardPage);
    case PageId.Displays:
      return configPageOf((ready) => (
        <DisplaysPage {...named} editor={ready} host={host} report={report} />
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
        <ShellPage {...opened} declared={files?.options} editor={ready} />
      ));
  }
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
            ...changedEditor(state.document, overrides.overrides),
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
        : temporaryEditor(state.document, overrides, report);
    case ConfigKind.None:
    case ConfigKind.Module:
      return temporaryEditor(state.document, overrides, report);
  }
};

/** An editor whose changes are temporary, laid over `document`. */
const temporaryEditor = (
  document: ConfigDocument,
  {
    overrides,
    set,
  }: Pick<ReturnType<typeof useConfigOverrides>, "overrides" | "set">,
  report: Report,
): ConfigEditor => {
  return {
    ...changedEditor(document, overrides),
    readOnly: undefined,
    report,
    set: (path, value) => {
      set(path, value).catch(report("Couldn't change the setting"));
    },
    temporary: true,
  };
};

/** `document` with `overrides` laid over it, and the settings it makes. */
const changedEditor = (
  document: ConfigDocument,
  overrides: readonly ConfigOverride[],
): Pick<ConfigEditor, "document" | "settings"> => {
  const changed = withOverrides(document, overrides);
  return {
    document: changed,
    settings: readSettings(changed).match({
      Err: (why) => {
        throw new Error(
          `The desktop took a change the form can't read: ${why}`,
        );
      },
      Ok: (settings) => settings,
    }),
  };
};

/** A window too narrow for the sidebar and a page beside it. */
const NARROW = "@container (max-width: 42rem)";

const windowStyles = css({
  backgroundColor: "page",
  blockSize: "100%",
  color: "foreground",
  containerType: "inline-size",
});

const layoutStyles = grid({
  [NARROW]: { gridTemplateColumns: "minmax(0, 1fr)" },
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
