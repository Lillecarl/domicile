"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";

import { css } from "../../styled-system/css";
import { BootSplash } from "./BootSplash";
import type { Desktop } from "./desktops";
import { PICKED, pickedDesktop } from "./desktops";

const Desk = dynamic(() => import("./Desk").then(({ Desk }) => Desk), {
  ssr: false,
});

const PLAIN = "domicile-site:plain";
/** Big enough for a desktop, with a mouse. */
const ROOMY = "(min-width: 1024px) and (pointer: fine)";

type Props = {
  chapters: readonly { slug: string; title: string }[];
  /** The pages in the windows under the first chapter's. */
  underFirst: readonly { slug: string; title: string }[];
};

/**
 * The desk, over the plain page, on a big screen with a mouse unless the
 * visitor left it before. The plain page stays for everyone else, and for
 * search engines.
 */
export const DeskBoot = ({ chapters, underFirst }: Props) => {
  const [shown, setShown] = useState(false);
  const [desktop, setDesktop] = useState<Desktop>("manganese");
  const here = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("desktop");
    const picked = pickedDesktop(asked, kept(PICKED));
    keep(() => window.localStorage.setItem(PICKED, picked));
    if (asked !== null) {
      // Asking for a desktop asks for the desk, even after leaving it.
      keep(() => window.localStorage.removeItem(PLAIN));
      // Asked once: a reload, such as leaving the desk, mustn't ask again.
      const url = new URL(window.location.href);
      url.searchParams.delete("desktop");
      window.history.replaceState(window.history.state, "", url);
    }
    setDesktop(picked);
    const roomy =
      // A desk window showing the homepage gets the plain page.
      (window.frameElement ?? undefined) === undefined &&
      window.matchMedia(ROOMY).matches &&
      kept(PLAIN) === null &&
      !new URLSearchParams(window.location.search).has("plain");
    setShown(roomy);
    if (!roomy) {
      // No desk: the splash goes at once.
      document.documentElement.dataset.desk = "plain";
    }
  }, []);
  const ready = useCallback(() => {
    document.documentElement.dataset.desk = "ready";
  }, []);
  useEffect(() => {
    // The page under the desk is out of reach of the keyboard and screen
    // readers while the desk is up.
    const parent = here.current?.parentElement;
    if (parent === null || parent === undefined) {
      throw new Error("desk: no page to put the desk over");
    } else {
      for (const sibling of parent.children) {
        if (sibling !== here.current) {
          sibling.toggleAttribute("inert", shown);
        }
      }
    }
  }, [shown]);
  const fail = useCallback(() => {
    // A desktop that didn't boot isn't tried again: Manganese runs next time.
    keep(() => window.localStorage.removeItem(PICKED));
    window.location.replace(`${window.location.pathname}?plain`);
  }, []);
  // Manganese takes over the document (its global styles, the theme on
  // `<html>`) and can't be unmounted, so the plain page comes back by reload.
  const leave = useCallback(() => {
    if (keep(() => window.localStorage.setItem(PLAIN, ""))) {
      window.location.reload();
    } else {
      fail();
    }
  }, [fail]);
  const enter = () => {
    keep(() => window.localStorage.removeItem(PLAIN));
    // The splash covers the windows opening.
    delete document.documentElement.dataset.desk;
    setShown(true);
  };
  return (
    // The splash sits beside the desk, out of the page made inert under it,
    // so it takes the clicks made while the desk boots.
    <div ref={here}>
      <BootSplash />
      {shown ? (
        <Desk
          chapters={chapters}
          desktop={desktop}
          onFail={fail}
          onLeave={leave}
          onReady={ready}
          underFirst={underFirst}
        />
      ) : (
        <button className={enterStyles} onClick={enter} type="button">
          Boot the desktop
        </button>
      )}
    </div>
  );
};

/** What is kept under `key`: nothing in a browser told to keep nothing. */
const kept = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** Whether `change` was kept: a browser told to keep nothing refuses it. */
const keep = (change: () => void): boolean => {
  try {
    change();
    return true;
  } catch {
    return false;
  }
};

const enterStyles = css({
  backgroundColor: "accent",
  borderRadius: "full",
  bottom: 6,
  color: "background",
  cursor: "pointer",
  display: { base: "none", lg: "block" },
  fontWeight: "semibold",
  paddingBlock: 3,
  paddingInline: 5,
  position: "fixed",
  right: 6,
  zIndex: 40,
});
