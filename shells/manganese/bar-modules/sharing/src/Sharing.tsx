import { sourceName } from "@domicile-desktop/manganese-portal-dialog/source-name";
import type {
  Browser,
  BrowserWindow,
} from "@domicile-desktop/sdk/desktop/browser";
import type { Portals } from "@domicile-desktop/sdk/desktop/portals";
import type { Session as DesktopSession } from "@domicile-desktop/sdk/desktop/session";
import type { Capturing } from "@domicile-desktop/sdk/portal";
import {
  Captured,
  CapturedKind,
  CapturingKind,
} from "@domicile-desktop/sdk/portal";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import type { App } from "@domicile-desktop/sdk-component-library/useAppNames";
import { useAppNames } from "@domicile-desktop/sdk-component-library/useAppNames";
import type { AppsDesktop } from "@domicile-desktop/system-apps/apps-desktop";
import { AppWindowIcon } from "@phosphor-icons/react/dist/ssr/AppWindow";
import { GlobeIcon } from "@phosphor-icons/react/dist/ssr/Globe";
import { MonitorIcon } from "@phosphor-icons/react/dist/ssr/Monitor";
import { ScreencastIcon } from "@phosphor-icons/react/dist/ssr/Screencast";
import { SelectionIcon } from "@phosphor-icons/react/dist/ssr/Selection";
import { SquaresFourIcon } from "@phosphor-icons/react/dist/ssr/SquaresFour";
import { StopIcon } from "@phosphor-icons/react/dist/ssr/Stop";
import { useEffect, useState } from "react";
import { css } from "../styled-system/css";
import { center, flex, hstack } from "../styled-system/patterns";

/**
 * What the indicator reads: captures, the browser windows pages share,
 * applications' desktop entries and when the desktop is locked.
 */
export type SharingDesktop = AppsDesktop & {
  readonly browser: Pick<Browser, "on" | "stopSharing" | "windows">;
  readonly portals: Pick<Portals, "capturing" | "on" | "stopCapturing">;
  readonly session: Pick<DesktopSession, "locked" | "on">;
};

type Props = {
  /** The desktop whose captures to show. */
  domicile: SharingDesktop;
};

/** A running screen cast. */
type ScreenCast = Extract<Capturing, { kind: CapturingKind.ScreenCast }>;

/**
 * Top bar sharing indicator: a red pill naming what is shared, shown while an
 * application records the desktop through the ScreenCast portal or a web page
 * shares a browser window. Its panel lists each, what it shares and a button
 * that stops it. Agents are `<Agents />`'s, and input sessions `<PortalDialogs />`'s.
 */
export const Sharing = ({ domicile }: Props) => {
  const [capturing, setCapturing] = useState<readonly ScreenCast[]>([]);
  const [pages, setPages] = useState<readonly BrowserWindow[]>([]);
  const apps = useAppNames(domicile, [
    ...capturing.map((capture) => capture.appId),
    ...capturing.flatMap((capture) => windowAppIds(capture.sources)),
  ]);

  useEffect(() => {
    const { portals } = domicile;
    const heard = () => {
      setCapturing(
        (portals.capturing ?? []).filter((session) => isScreenCast(session)),
      );
    };
    heard();
    return portals.on("change", heard);
  }, [domicile]);

  useEffect(() => {
    const heard = () => {
      setPages(
        (domicile.browser.windows ?? []).filter(({ isShared }) => isShared),
      );
    };
    heard();
    return domicile.browser.on("change", heard);
  }, [domicile]);

  return capturing.length + pages.length > 0 ? (
    <Casts
      apps={apps}
      capturing={capturing}
      pages={pages}
      stop={(id) => {
        domicile.portals.stopCapturing(id);
      }}
      stopPage={(id) => {
        domicile.browser.stopSharing(id);
      }}
    />
  ) : undefined;
};

/** The red pill, and its panel of each application's cast and page's share. */
const Casts = ({
  apps,
  capturing,
  pages,
  stop,
  stopPage,
}: {
  apps: (appId: string) => App;
  capturing: readonly ScreenCast[];
  /** The browser windows web pages share. */
  pages: readonly BrowserWindow[];
  stop: (id: number) => void;
  stopPage: (id: string) => void;
}) => (
  <Popover
    align="center"
    label="Sharing"
    side="bottom"
    tone="overPhoto"
    tooltip={who(apps, capturing, pages)}
    trigger={
      <button className={triggerStyles} type="button">
        <ScreencastIcon aria-hidden size={15} weight="bold" />
        {`Sharing ${what([
          ...capturing.flatMap(({ sources }) => sources),
          ...pages.map(pageSource),
        ])}`}
      </button>
    }
  >
    <div className={panelStyles}>
      {capturing.map((capture) => (
        <Session
          app={apps(capture.appId)}
          apps={apps}
          key={capture.id}
          label={`Shared by ${apps(capture.appId).name}`}
          sources={capture.sources}
          stop={() => {
            stop(capture.id);
          }}
        />
      ))}
      {pages.map((page) => (
        <Session
          app={WEB_PAGE}
          apps={apps}
          key={`page:${page.id}`}
          label="Shared with a web page"
          sources={[pageSource(page)]}
          stop={() => {
            stopPage(page.id);
          }}
        />
      ))}
    </div>
  </Popover>
);

/** Who shares, in the panel, when a page does: the engine names none. */
const WEB_PAGE: App = { icon: undefined, name: "A web page" };

/** The browser window a page shares, as a source of a cast. */
const pageSource = ({ id, title, url }: BrowserWindow): Captured =>
  Captured.BrowserWindow({ id, title: title === "" ? url : title });

/** One share: who, each source it takes, and a stop button. */
const Session = ({
  app,
  apps,
  label,
  sources,
  stop,
}: {
  app: App;
  apps: (appId: string) => App;
  /** What names its list of sources. */
  label: string;
  sources: readonly Captured[];
  stop: () => void;
}) => (
  <section className={sessionStyles}>
    <span className={whoStyles}>
      {app.icon !== undefined && (
        <img alt="" className={appIconStyles} src={app.icon} />
      )}
      {app.name}
    </span>
    <ul aria-label={label} className={sourcesStyles}>
      {sources.map((source) => (
        <Source apps={apps} key={sourceKey(source)} source={source} />
      ))}
    </ul>
    <Button
      beforeIcon={<StopIcon aria-hidden weight="fill" />}
      onClick={stop}
      size="sm"
      variant="danger"
    >
      Stop sharing
    </Button>
  </section>
);

/** A source's icon, its name, and what of it is shared. */
const Source = ({
  apps,
  source,
}: {
  apps: (appId: string) => App;
  source: Captured;
}) => (
  <li className={sourceStyles}>
    <span className={sourceIconStyles}>
      <SourceIcon apps={apps} source={source} />
    </span>
    <span className={sourceTextStyles}>
      <span className={sourceNameStyles}>{nameOf(source)}</span>
      <span className={detailStyles}>{detail(apps, source)}</span>
    </span>
  </li>
);

const SourceIcon = ({
  apps,
  source,
}: {
  apps: (appId: string) => App;
  source: Captured;
}) => {
  switch (source.kind) {
    case CapturedKind.Window: {
      const { icon } = apps(source.appId);
      return icon === undefined ? (
        <AppWindowIcon aria-hidden size={18} />
      ) : (
        <img alt="" className={windowIconStyles} src={icon} />
      );
    }
    case CapturedKind.BrowserWindow:
      return <GlobeIcon aria-hidden size={18} />;
    case CapturedKind.Monitor:
      return <MonitorIcon aria-hidden size={18} />;
    case CapturedKind.Desk:
      return <SquaresFourIcon aria-hidden size={18} />;
    case CapturedKind.Region:
      return <SelectionIcon aria-hidden size={18} />;
  }
};

/** A source's name in the panel: a browser window by its title alone. */
const nameOf = (source: Captured): string =>
  source.kind === CapturedKind.BrowserWindow
    ? source.title
    : sourceName(source);

/** What of a source is shared, or whose window it is. */
const detail = (apps: (appId: string) => App, source: Captured): string => {
  switch (source.kind) {
    case CapturedKind.Window:
      return source.appId === "" ? "Window" : apps(source.appId).name;
    case CapturedKind.BrowserWindow:
      return "Browser window";
    case CapturedKind.Monitor:
      return source.description === ""
        ? "Whole screen"
        : `Whole screen · ${source.name}`;
    case CapturedKind.Desk:
      return "Every screen";
    case CapturedKind.Region:
      return `${String(source.size[0])} × ${String(source.size[1])}`;
  }
};

/** The pill's hover text: who is sharing. */
const who = (
  apps: (appId: string) => App,
  capturing: readonly ScreenCast[],
  pages: readonly BrowserWindow[],
): string => {
  const names = [
    ...capturing.map(({ appId }) => apps(appId).name),
    ...(pages.length === 0 ? [] : ["a web page"]),
  ];
  const last = names.at(-1);
  return names.length > 1 && last !== undefined
    ? `Shared with ${names.slice(0, -1).join(", ")} and ${last}`
    : `Shared with ${names.join("")}`;
};

/**
 * What `sources` are, after "Sharing": one source by its kind, several of a
 * kind counted, and several kinds as things.
 */
const what = (sources: readonly Captured[]): string => {
  const kinds = new Set(sources.map((source) => noun(source.kind)));
  const [kind] = kinds;
  if (kinds.size !== 1 || kind === undefined) {
    return `${String(sources.length)} things`;
  } else {
    return sources.length === 1
      ? kind.one
      : `${String(sources.length)} ${kind.many}`;
  }
};

/** A source kind's name, alone and counted. */
const noun = (kind: CapturedKind): { one: string; many: string } => {
  switch (kind) {
    case CapturedKind.Window:
    case CapturedKind.BrowserWindow:
      return WINDOW;
    case CapturedKind.Monitor:
      return SCREEN;
    case CapturedKind.Desk:
      return ALL_SCREENS;
    case CapturedKind.Region:
      return AREA;
  }
};

// One object per noun, so `what` counts the kinds that share one as one.
const WINDOW = { many: "windows", one: "window" };
const SCREEN = { many: "screens", one: "screen" };
const ALL_SCREENS = { many: "screens", one: "all screens" };
const AREA = { many: "areas", one: "area" };

/** The app ids of the windows among `sources`, to name and draw them. */
const windowAppIds = (sources: readonly Captured[]): string[] =>
  sources.flatMap((source) =>
    source.kind === CapturedKind.Window && source.appId !== ""
      ? [source.appId]
      : [],
  );

const isScreenCast = (session: Capturing): session is ScreenCast =>
  session.kind === CapturingKind.ScreenCast;

const sourceKey = (source: Captured): string => {
  switch (source.kind) {
    case CapturedKind.Window:
      return `window:${source.id}`;
    case CapturedKind.BrowserWindow:
      return `browser-window:${source.id}`;
    case CapturedKind.Monitor:
      return `monitor:${source.name}`;
    case CapturedKind.Desk:
      return "desk";
    case CapturedKind.Region:
      return `region:${source.position.join(",")}:${source.size.join("x")}`;
  }
};

// Red, as recording lights are, so it stands out from the bar's white icons.
const triggerStyles = hstack({
  _hover: {
    backgroundColor: "color-mix(in oklab, {colors.dangerFill} 85%, black)",
  },
  backgroundColor: "dangerFill",
  blockSize: 6,
  borderRadius: "lg",
  borderStyle: "none",
  color: "onPhoto",
  cursor: "pointer",
  flexShrink: 0,
  fontSize: "sm",
  fontWeight: "semibold",
  gap: 1.5,
  paddingInline: 2.5,
  textShadow: "none",
  transition: "background-color {durations.fast} {easings.default}",
  whiteSpace: "nowrap",
});

const panelStyles = flex({
  direction: "column",
  gap: 4,
  inlineSize: 72,
  paddingBlock: 1.5,
});

const sessionStyles = flex({ direction: "column", gap: 2 });

const whoStyles = hstack({ fontWeight: "semibold", gap: 2 });

const appIconStyles = css({ blockSize: 5, flexShrink: 0, inlineSize: 5 });

const sourcesStyles = flex({
  backgroundColor: "fill",
  borderRadius: "lg",
  direction: "column",
  listStyle: "none",
  margin: 0,
  padding: 1,
});

const sourceStyles = hstack({ gap: 3, padding: 1.5 });

const sourceIconStyles = center({
  backgroundColor: "fillHover",
  blockSize: 8,
  borderRadius: "md",
  flexShrink: 0,
  inlineSize: 8,
});

const windowIconStyles = css({ blockSize: 5, inlineSize: 5 });

const sourceTextStyles = flex({ direction: "column", minInlineSize: 0 });

const sourceNameStyles = css({
  fontSize: "sm",
  fontWeight: "medium",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const detailStyles = css({ color: "textSoft", fontSize: "xs" });
