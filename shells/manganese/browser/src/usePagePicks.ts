import type { DomicilePointedElement } from "@domicile-desktop/sdk/domicile-host";
import { logger } from "@domicile-desktop/sdk/logger";
import {
  WEBVIEW_GUEST_KEYDOWN_EVENT,
  WEBVIEW_OUTLINES_EVENT,
  WEBVIEW_PICK_EVENT,
  WEBVIEW_PICK_HOVER_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { useCallback, useEffect, useEffectEvent, useState } from "react";

import type { PagePick } from "./picked-text";
import { pickedPlace } from "./picked-text";

const log = logger("browser");

/** The most elements the engine outlines at once. */
export const MOST_PICKS = 100;

type Options = {
  /** The page's address. */
  address: string;
  /** Escape pressed in the page. */
  onEscape: () => void;
  /** Whether a press picks nothing, as while choosing what to hide. */
  paused: boolean;
  /** Whether the mode is on. */
  picking: boolean;
  view: HTMLWebViewElement | null;
};

/** A browser window's pick mode. */
export type PagePicks = {
  /** The element under the pointer, while picking. */
  hovered: DomicilePointedElement | undefined;
  /**
   * Where what {@link useOutlined}'s selector matches is, of what is in view,
   * and how many it matches in all.
   */
  matches: { boxes: readonly DOMRectReadOnly[]; total: number };
  /** What just happened, for {@link PageElementPicker} to say. */
  notice: PickNotice | undefined;
  pick: (element: DomicilePointedElement) => void;
  picks: readonly PagePick[];
  remove: (ref: string) => void;
  say: (text: string, undo?: Undo) => void;
  /** Picks the element around the one `ref` names in its place. */
  widen: (ref: string) => void;
};

/** A line said once; each has its own `serial`, so a repeat is said again. */
export type PickNotice = {
  serial: number;
  text: string;
  undo: Undo | undefined;
};

/** What a notice offers to take back, while the page is on the same site. */
export type Undo = { run: () => void; site: string };

/**
 * A browser window's pick mode: while on, the engine keeps the mouse from
 * the page and reports what is under it, and a press picks an element or lets
 * it go again. The picks follow their elements as the page scrolls, and go
 * when the page becomes another or the mode ends.
 */
export const usePagePicks = ({
  address,
  onEscape,
  paused,
  picking,
  view,
}: Options): PagePicks => {
  const [hovered, setHovered] = useState<DomicilePointedElement | undefined>(
    undefined,
  );
  const [picks, setPicks] = useState<readonly PagePick[]>([]);
  const [matches, setMatches] = useState(NO_MATCHES);
  const [notice, setNotice] = useState<PickNotice | undefined>(undefined);

  const say = useCallback((text: string, undo?: Undo) => {
    setNotice((said) => ({ serial: (said?.serial ?? 0) + 1, text, undo }));
  }, []);

  // Another page's elements are not on this one. Adjusted during render, so
  // the old picks are never drawn or copied under the new address.
  const place = pickedPlace(address);
  const [shown, setShown] = useState({ picking, place });
  if (shown.place !== place || shown.picking !== picking) {
    setShown({ picking, place });
    setPicks([]);
    setHovered(undefined);
    setMatches(NO_MATCHES);
    if (picking && !shown.picking) {
      setNotice(undefined);
    } else if (shown.picking && !picking && notice?.undo === undefined) {
      // What was just hidden matters more, with its Undo.
      say("Right-click the page to pick again");
    }
  }

  const pick = useCallback((element: DomicilePointedElement) => {
    setPicks((picked) => toggled(picked, element));
  }, []);

  const remove = useCallback((ref: string) => {
    setPicks((picked) => picked.filter(({ element }) => element.ref !== ref));
  }, []);

  const widen = useCallback(
    (ref: string) => {
      if (view === null) {
        throw new Error("pick mode: no page to widen a pick in");
      } else {
        const around = picks.find(({ element }) => element.ref === ref)?.element
          .ancestors[0];
        if (around === undefined) {
          throw new Error("pick mode: nothing around a pick to widen it to");
        } else {
          view
            .elementFor(around.ref)
            .then((wider) => {
              if (wider === null) {
                say("That part of the page is gone");
              } else {
                setPicks((picked) => widened(picked, ref, wider));
              }
            })
            .catch((error: unknown) => {
              // The page navigated away as it was read, so there is nothing left to widen.
              log.error("Couldn't widen a pick", error);
            });
        }
      }
    },
    [picks, say, view],
  );

  const pressed = useEffectEvent((element: DomicilePointedElement) => {
    if (!paused) {
      pick(element);
    }
  });

  // Keys still reach the page, and a touch can give it the keyboard.
  const escaped = useEffectEvent(() => {
    onEscape();
  });

  // The engine's own pick mode, for as long as this one is on.
  useEffect(() => {
    if (view === null || !picking) {
      return undefined;
    } else {
      const hover = () => {
        setHovered(view.pickHover() ?? undefined);
      };
      const press = (event: DomicilePickEvent) => {
        pressed(event.element());
      };
      const moved = () => {
        const outlines = view.outlines();
        const drawn = new Map(
          outlines.elements.map(({ box, ref }) => [ref, box]),
        );
        setPicks((picked) => picked.map((it) => placedIn(it, drawn)));
        setMatches({ boxes: outlines.matches, total: outlines.total });
      };
      const key = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          escaped();
        }
      };
      view.addEventListener(WEBVIEW_PICK_HOVER_EVENT, hover);
      view.addEventListener(WEBVIEW_PICK_EVENT, press);
      view.addEventListener(WEBVIEW_OUTLINES_EVENT, moved);
      view.addEventListener(WEBVIEW_GUEST_KEYDOWN_EVENT, key);
      view.startPicking();
      return () => {
        view.removeEventListener(WEBVIEW_PICK_HOVER_EVENT, hover);
        view.removeEventListener(WEBVIEW_PICK_EVENT, press);
        view.removeEventListener(WEBVIEW_OUTLINES_EVENT, moved);
        view.removeEventListener(WEBVIEW_GUEST_KEYDOWN_EVENT, key);
        view.stopPicking();
        view.outline([], "");
      };
    }
  }, [picking, view]);

  return {
    hovered,
    matches,
    notice,
    pick,
    picks,
    remove,
    say,
    widen,
  };
};

/**
 * Has the engine follow `picks`, and what `selector` matches, in `view`'s page
 * while `picking`, for {@link usePagePicks} to hear of.
 */
export const useOutlined = ({
  picking,
  picks,
  selector,
  view,
}: Pick<Options, "picking" | "view"> &
  Pick<PagePicks, "picks"> & { selector: string }): void => {
  // Joined, so a pick that only moved does not ask again, which would answer
  // with another move.
  const refs = picks.map(({ element }) => element.ref).join("\n");
  useEffect(() => {
    if (view !== null && picking) {
      view.outline(refs === "" ? [] : refs.split("\n"), selector);
    }
  }, [picking, refs, selector, view]);
};

const NO_MATCHES: PagePicks["matches"] = { boxes: [], total: 0 };

/** `picks` with `element` picked, or let go when it already was. */
const toggled = (
  picks: readonly PagePick[],
  element: DomicilePointedElement,
): readonly PagePick[] => {
  if (holds(picks, element.ref)) {
    return picks.filter((pick) => pick.element.ref !== element.ref);
  } else {
    return picks.length < MOST_PICKS ? [...picks, pickOf(element)] : picks;
  }
};

/** `picks` with `wider` in place of `ref`, once even if it was a pick too. */
const widened = (
  picks: readonly PagePick[],
  ref: string,
  wider: DomicilePointedElement,
): readonly PagePick[] =>
  holds(picks, wider.ref)
    ? picks.filter(({ element }) => element.ref !== ref)
    : picks.map((pick) => (pick.element.ref === ref ? pickOf(wider) : pick));

const holds = (picks: readonly PagePick[], ref: string): boolean =>
  picks.some(({ element }) => element.ref === ref);

const pickOf = (element: DomicilePointedElement): PagePick => ({
  box: element.box,
  drawn: true,
  element,
});

/** `pick` where the page now draws it, if it does. */
const placedIn = (
  pick: PagePick,
  drawn: ReadonlyMap<string, DOMRectReadOnly>,
): PagePick => {
  const box = drawn.get(pick.element.ref);
  return box === undefined
    ? { ...pick, drawn: false }
    : { ...pick, box, drawn: true };
};
