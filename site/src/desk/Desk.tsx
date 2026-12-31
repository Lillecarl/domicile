"use client";

import { Ok, Some } from "@cprussin/option-result";
import type { Shell } from "@domicile-desktop/sdk/shell";
import type { DbusSignal, Listened } from "@domicile-desktop/sdk/system";
import { WEBVIEW_FOCUS_REQUEST_EVENT } from "@domicile-desktop/sdk/webview-element";
import { useCallback, useEffect, useRef, useState } from "react";

import { css } from "../../styled-system/css";
import { CommunityIcon } from "../page/community";
import { REPO } from "../page/repo";
import { chapterWindow, watchChapters } from "./chapter-watch";
import { DesktopMenu, desktopMenu } from "./DesktopMenu";
import type { Desktop } from "./desktops";
import { fakeScreen } from "./fake-screen";
import { heading, LANDS_WITHIN } from "./heading";
import { ReleaseNotesLink, releaseNotesMenu } from "./ReleaseNotes";
import { loadShowcase } from "./showcase";
import { siteApps, siteLaunch, siteTerminal } from "./site-apps";
import { siteBar } from "./site-bar";
import { standInForWindows, TERMINAL } from "./stand-ins";
import { Tour } from "./Tour";
import { useTourKeys } from "./tour-keys";

type Props = {
  /** Each chapter's page, in order: one workspace each. */
  chapters: readonly { slug: string; title: string }[];
  /** The pages in the windows under the first chapter's. */
  underFirst: readonly { slug: string; title: string }[];
  /** Which desktop runs the desk. */
  desktop: Desktop;
  /** Back to the plain page, for good. */
  onLeave: () => void;
  /** Back to the plain page, this once: the desk didn't boot. */
  onFail: () => void;
  /** The desk is up, with every window's page loaded. */
  onReady: () => void;
};

/** Set once the visitor has seen the tip about workspaces. */
const TOURED = "domicile-site:toured";

/** What the page can ask of the desk once it's booted. */
type Driver = { goTo: (index: number) => void };

/**
 * Manganese, for real, on a pretend computer: each chapter's page in a
 * browser window on a workspace of its own.
 */
export const Desk = ({
  chapters,
  underFirst,
  desktop,
  onLeave,
  onFail,
  onReady,
}: Props) => {
  const root = useRef<HTMLDivElement>(null);
  const driver = useRef<Driver>(undefined);
  const [ready, setReady] = useState(false);
  // For the callbacks the desk holds from its boot, which see no new state.
  const isReady = useRef(false);
  const [current, setCurrent] = useState(0);
  const [where] = useState(heading);
  const [tip, setTip] = useState(false);
  const booted = useCallback((driving: Driver) => {
    driver.current = driving;
  }, []);
  const up = useCallback(() => {
    isReady.current = true;
    setReady(true);
    setTip(window.localStorage.getItem(TOURED) === null);
    onReady();
  }, [onReady]);
  const tipDone = useCallback(() => {
    window.localStorage.setItem(TOURED, "");
    setTip(false);
  }, []);
  const chapterShown = useCallback(
    (index: number) => {
      if (where.shown(index)) {
        setCurrent(index);
      }
      // Once the visitor can move around, moving at all means they found the
      // workspaces: the tip's done its job. The boot's own moves, which end
      // on the first chapter perhaps a moment after it's up, don't count.
      if (isReady.current && index !== 0) {
        tipDone();
      }
    },
    [tipDone, where],
  );
  const go = useCallback(
    (index: number) => {
      if (
        driver.current !== undefined &&
        index >= 0 &&
        index < chapters.length
      ) {
        // The tour moves at once, so a click while the desk is still
        // sliding steps on from where it's going, not from where it was.
        where.go(index);
        setCurrent(index);
        driver.current.goTo(index);
        tipDone();
        setTimeout(() => {
          const really = where.landed();
          if (really !== undefined) {
            setCurrent(really);
          }
        }, LANDS_WITHIN);
      }
    },
    [chapters.length, tipDone, where],
  );
  useEffect(() => {
    const mountedIn = root.current;
    if (mountedIn === null) {
      throw new Error("desk: nothing to mount manganese in");
    } else {
      return boot(mountedIn, chapters, underFirst, desktop, {
        onBooted: booted,
        onChapter: chapterShown,
        onFail,
        onLeave,
        onReady: up,
      });
    }
  }, [
    chapters,
    underFirst,
    desktop,
    onLeave,
    onFail,
    up,
    booted,
    chapterShown,
  ]);
  useTourKeys(ready, (step) => {
    go(current + step);
  });
  return (
    <>
      <div className={deskStyles} ref={root} />
      {ready ? (
        <Tour
          chapters={chapters.map(({ title }) => title)}
          current={current}
          onGo={go}
          onTipDone={tipDone}
          // Only Manganese numbers its workspaces in the bar.
          tip={tip && desktop === "manganese"}
        />
      ) : undefined}
    </>
  );
};

/**
 * Runs `desktop` in `mountedIn`, then opens the chapters; returns how to stop
 * driving it. The desktop itself stays until the page reloads.
 */
const boot = (
  mountedIn: HTMLElement,
  chapters: Props["chapters"],
  underFirst: Props["underFirst"],
  desktop: Desktop,
  {
    onBooted,
    onChapter,
    onFail,
    onLeave,
    onReady,
  }: Pick<Props, "onFail" | "onLeave" | "onReady"> & {
    /** How to drive the desk, once it's up. */
    onBooted: (driver: Driver) => void;
    /** Which chapter is on screen, each time it changes. */
    onChapter: (index: number) => void;
  },
): (() => void) => {
  let pageOf = (_window: string): string | undefined => undefined;
  const { framesLoaded, stop } = standInForWindows(mountedIn, {
    apps: { foot: TERMINAL },
    pageOf: (window) => pageOf(window),
  });
  let stopped = false;
  let resize: (() => void) | undefined;
  const watching = watchChapters(
    mountedIn,
    chapters.map(({ slug }) => slug),
    onChapter,
  );
  import("@domicile-desktop/sdk/fake-desktop")
    .then(async ({ FakeDesktop, fakeListening }) => {
      // Strict mode's first run stops before the imports land.
      if (!stopped) {
        const fake = new FakeDesktop();
        pageOf = (window) =>
          fake.domicile.browser.windows?.find(({ id }) => id === window)?.url;
        fake.set({ displays: { list: [fakeScreen()] } });
        const goTo = (index: number) => {
          const slug = chapters[index]?.slug;
          if (desktop === "manganese") {
            fake.press(`Meta+${(index + 1).toString()}`);
          } else if (slug !== undefined) {
            // Each desktop goes to a window its own way: its page asks.
            chapterWindow(mountedIn, slug)?.dispatchEvent(
              new Event(WEBVIEW_FOCUS_REQUEST_EVENT),
            );
          }
        };
        fake.answer("apps.installed", () => Ok(siteApps(chapters)));
        // A shell's own way to a terminal is the launcher's.
        fake.answer("apps.terminal", () => Ok(Some([...siteTerminal])));
        // The launcher waits on the icon theme, which a pretend computer has
        // none of: no signal ever comes, and nothing is set. Anything else
        // asked of D-Bus stays unanswered, as it was.
        fake.answer("dbus.match", fakeListening<Listened<DbusSignal>>().answer);
        fake.answer("dbus.call", ({ member }) =>
          member === "ReadAll"
            ? Ok({ body: [{}], signature: "a{sa{sv}}" })
            : new Promise<never>(() => undefined),
        );
        fake.answer("processes.launch", (argv) => {
          const known = siteLaunch(argv, chapters, {
            goTo,
            open: (url) => {
              window.open(url, "_blank", "noopener");
            },
            terminal: () => {
              fake.appear("foot", { title: "foot" });
            },
          });
          if (!known) {
            // biome-ignore lint/suspicious/noConsole: a pretend computer runs nothing else
            console.error("desk: nothing here runs", argv);
          }
        });
        const mount = await shellFor(desktop, onLeave);
        // Strict mode's first run stops before the desktop loads.
        if (!stopped) {
          mount(mountedIn, fake.domicile);
          resize = () => {
            fake.set({ displays: { list: [fakeScreen()] } });
          };
          window.addEventListener("resize", resize);
          await openChapters(fake, chapters, underFirst, desktop);
          goTo(0);
          await Promise.race([
            framesLoaded().then(() => settled(mountedIn)),
            // A page that never loads, or a motion that never ends, mustn't
            // keep the desk behind the splash.
            new Promise((resolve) => setTimeout(resolve, READY_AT_MOST)),
          ]);
          if (!stopped) {
            onBooted({ goTo });
            onReady();
          }
        }
      }
    })
    .catch((error: unknown) => {
      // biome-ignore lint/suspicious/noConsole: the plain page stands in, so say why
      console.error("desk: the desktop didn't boot", error);
      onFail();
    });
  return () => {
    stopped = true;
    watching.disconnect();
    if (resize !== undefined) {
      window.removeEventListener("resize", resize);
    }
    stop();
  };
};

/** The longest the desk waits for its pages and motions, in milliseconds. */
const READY_AT_MOST = 8000;

type Fake = InstanceType<
  typeof import("@domicile-desktop/sdk/fake-desktop").FakeDesktop
>;

/**
 * Each chapter in a browser window on a workspace of its own, the first over
 * `underFirst`'s side by side.
 */
const openChapters = async (
  fake: Fake,
  chapters: Props["chapters"],
  underFirst: Props["underFirst"],
  desktop: Desktop,
): Promise<void> => {
  const later = () => new Promise((resolve) => setTimeout(resolve, 50));
  const open = async ({ slug, title }: { slug: string; title: string }) => {
    fake.openBrowser(`${window.location.origin}/desk/${slug}`, { title });
    await later();
  };
  for (const [index, chapter] of chapters.entries()) {
    fake.press(`Meta+${(index + 1).toString()}`);
    await later();
    await open(chapter);
    if (index === 0) {
      for (const [beside, page] of underFirst.entries()) {
        await open(page);
        if (desktop === "manganese") {
          // Out of the tabs: the first under the chapter, the next beside it.
          fake.press(beside === 0 ? "Meta+v" : "Meta+b");
          await later();
        }
      }
      if (desktop === "manganese") {
        fake.press("Meta+k");
        await later();
      }
    }
  }
};

/**
 * Once every motion in `element` that ends has ended or been cut short:
 * windows sliding in.
 */
const settled = async (element: HTMLElement): Promise<void> => {
  await Promise.allSettled(
    element
      .getAnimations({ subtree: true })
      .filter(
        (animation) =>
          animation.effect?.getComputedTiming().endTime !==
          Number.POSITIVE_INFINITY,
      )
      .map((animation) => animation.finished),
  );
};

/**
 * `desktop`, ready to mount, with the site's links and the choice of desktop
 * in its bar.
 */
const shellFor = async (
  desktop: Desktop,
  onLeave: () => void,
): Promise<Shell> => {
  if (desktop === "manganese") {
    const { DEFAULT_BAR, runManganese } = await import(
      "@domicile-desktop/manganese"
    );
    return runManganese({
      bar: siteBar(DEFAULT_BAR, <SiteLinks key="site" onLeave={onLeave} />),
      // Sites and `!` tags open nothing in a web page: it offers what does.
      launcherHint: "Open a chapter, the terminal, Install, Docs or GitHub",
    });
  } else {
    const { shellWith } = await loadShowcase(desktop);
    return shellWith({
      barMenus: [
        desktopMenu(desktop, onLeave),
        releaseNotesMenu((path) => {
          window.location.assign(path);
        }),
      ],
    });
  }
};

/** The site's own links, in the bar: few, so the buttons stand out. */
const SiteLinks = ({ onLeave }: { onLeave: () => void }) => (
  <span className={linksStyles}>
    <a className={plainLinkStyles} href="/docs">
      Docs
    </a>
    <a aria-label="GitHub" href={REPO} title="GitHub">
      <CommunityIcon icon="github" />
    </a>
    <ReleaseNotesLink />
    <DesktopMenu current="manganese" onLeave={onLeave} />
  </span>
);

const deskStyles = css({
  backgroundColor: "background",
  inset: 0,
  position: "fixed",
  zIndex: 50,
});
const linksStyles = css({
  "& a, & button": { cursor: "pointer" },
  alignItems: "center",
  display: "flex",
  fontSize: "sm",
  gap: 4,
  paddingInline: 2,
});
const plainLinkStyles = css({ _hover: { textDecoration: "underline" } });
