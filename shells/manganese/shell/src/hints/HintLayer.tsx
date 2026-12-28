import { pageOf } from "@domicile-desktop/manganese-window-management/picture-in-picture/page-of";
import { browserIdOf } from "@domicile-desktop/manganese-window-management/window";
import type { Browser } from "@domicile-desktop/sdk/desktop/browser";
import { logger } from "@domicile-desktop/sdk/logger";
import {
  WEBVIEW_LOADING_CHANGE_EVENT,
  WEBVIEW_PAGE_CHANGE_EVENT,
} from "@domicile-desktop/sdk/webview-element";
import { useEffect, useEffectEvent, useState } from "react";
import { createPortal } from "react-dom";

import { css, cx } from "../../styled-system/css";
import { labelsFor } from "./hint-labels";
import { controlsOf, titlesOf } from "./shell-targets";

const log = logger("windows");

/** What the user's keyboard layout types, by `KeyboardEvent.code`. */
type Layout = () => Promise<ReadonlyMap<string, string>>;

type Props = {
  /** The window with the keyboard, whose page is labeled. */
  active: string | undefined;
  layout?: Layout;
  /** `browser.hintTargets`. */
  listTargets: Browser["hintTargets"];
  /** Labels only the page's links, and opens the one picked in a new window. */
  newWindow: boolean;
  /** One was picked, or none will be: give the keyboard back. */
  onClose: () => void;
  onPickWindow: (id: string) => void;
  /** `browser.pressTarget`. */
  pressTarget: Browser["pressTarget"];
};

/** Something to press, and where its label goes on the desktop. */
type Target = {
  /** Centers the label on `y`, rather than hanging it from there. */
  centered: boolean;
  press: () => void;
  x: number;
  y: number;
};

type Hint = Target & { label: string };

/**
 * Hint mode, as Vimium's: a label on each link and control the focused window's
 * page shows, on each control in the bars and panels, and on each other
 * window. Typing a label presses what it is on.
 *
 * It listens to the page's keys, so the desktop keeps the keyboard while it is
 * up, as it does for a panel.
 */
export const HintLayer = ({
  active,
  layout = deskLayout,
  listTargets,
  newWindow,
  onClose,
  onPickWindow,
  pressTarget,
}: Props) => {
  const [hints, setHints] = useState<readonly Hint[]>([]);
  const [typed, setTyped] = useState("");
  // One was picked, or Escape pressed, which presses nothing. It is pressed
  // once that key is up: that gives a page the keyboard, and the key coming up
  // would go there, so the layer would never end.
  const [picked, setPicked] = useState<Pick<Target, "press"> | undefined>();

  const labeled = useEffectEvent((found: readonly Hint[]) => {
    if (picked === undefined) {
      if (found.length === 0) {
        onClose();
      } else {
        setHints(found);
      }
    }
  });
  const pickedWindow = useEffectEvent(onPickWindow);
  const dismissed = useEffectEvent(onClose);

  useEffect(() => {
    let isShown = true;
    hintsFor({
      active,
      layout,
      listTargets,
      newWindow,
      onPickWindow: pickedWindow,
      pressTarget,
    })
      .then((found) => {
        if (isShown) {
          labeled(found);
        }
      })
      .catch((error: unknown) => {
        log.error("could not label the desktop's links", error);
        dismissed();
      });
    return () => {
      isShown = false;
    };
  }, [active, layout, listTargets, newWindow, pressTarget]);

  // The labels name what the page showed before, so none may press what it
  // shows next.
  const left = useEffectEvent(() => {
    setHints([]);
    onClose();
  });
  useEffect(() => {
    const id = active === undefined ? undefined : browserIdOf(active);
    const listening = new AbortController();
    const heard = { signal: listening.signal };
    const changed = ({ target, type }: Event) => {
      const view = document.querySelector<HTMLWebViewElement>(
        `webview[window="${CSS.escape(id ?? "")}"]`,
      );
      // The end of a load changes nothing that is labeled.
      if (
        view !== null &&
        target === view &&
        (type === WEBVIEW_PAGE_CHANGE_EVENT || view.loading)
      ) {
        left();
      }
    };
    document.addEventListener(WEBVIEW_PAGE_CHANGE_EVENT, changed, heard);
    document.addEventListener(WEBVIEW_LOADING_CHANGE_EVENT, changed, heard);
    return () => {
      listening.abort();
    };
  }, [active]);

  const keyed = useEffectEvent((key: string) => {
    if (picked === undefined) {
      if (key === "Escape") {
        setPicked({ press: () => undefined });
      } else if (key === "Backspace") {
        setTyped(typed.slice(0, -1));
      } else {
        const next = `${typed}${key.toLowerCase()}`;
        const left = hints.filter(({ label }) => label.startsWith(next));
        const hint = left.find(({ label }) => label === next);
        if (hint !== undefined) {
          setPicked(hint);
        } else if (left.length > 0) {
          setTyped(next);
        }
      }
    }
  });
  const released = useEffectEvent(() => {
    if (picked !== undefined) {
      picked.press();
      onClose();
    }
  });
  useEffect(() => {
    // A page with focus gets every key itself. The desktop gives the focus
    // back once it has the keyboard again (see `useReclaimFocus`).
    const { activeElement } = document;
    if (activeElement instanceof HTMLElement && activeElement.matches(PAGE)) {
      activeElement.blur();
    }
    // Before anything in the shell hears them.
    const listening = new AbortController();
    const heard = { capture: true, signal: listening.signal };
    document.addEventListener(
      "keydown",
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        // A letter held while its user looks for the next is typed once.
        if (!event.repeat) {
          keyed(event.key);
        }
      },
      heard,
    );
    document.addEventListener(
      "keyup",
      (event) => {
        event.stopPropagation();
        released();
      },
      heard,
    );
    document.addEventListener("pointerdown", () => dismissed(), heard);
    document.addEventListener("wheel", () => dismissed(), heard);
    return () => {
      listening.abort();
    };
  }, []);

  // Over every panel: at the end of the document, at a dialog's depth.
  return createPortal(
    <div aria-hidden className={layerStyles}>
      {picked === undefined &&
        hints
          .filter(({ label }) => label.startsWith(typed))
          .map(({ centered, label, x, y }) => (
            <span
              className={cx(hintStyles, centered && centeredStyles)}
              data-hint=""
              key={label}
              style={{
                insetBlockStart: `${y.toString()}px`,
                insetInlineStart: `${x.toString()}px`,
              }}
            >
              <span className={typedStyles}>{typed}</span>
              {label.slice(typed.length)}
            </span>
          ))}
    </div>,
    document.body,
  );
};

/** A web page, a window's or an extension popup's. */
const PAGE = "webview";

/** Everything to label, the page's own first so its labels are the shortest. */
const hintsFor = async ({
  layout,
  ...from
}: Required<Omit<Props, "onClose">>): Promise<readonly Hint[]> => {
  const [page, typed] = await Promise.all([pageTargets(from), layout()]);
  const targets = from.newWindow
    ? page
    : [...page, ...windowTargets(from), ...controlTargets()];
  const labels = labelsFor(targets.length, typed);
  return targets.map((target, at) => ({ ...target, label: labels[at] ?? "" }));
};

const pageTargets = async ({
  active,
  listTargets,
  newWindow,
  pressTarget,
}: Omit<Props, "layout" | "onClose" | "onPickWindow">): Promise<
  readonly Target[]
> => {
  const id = active === undefined ? undefined : browserIdOf(active);
  const page = id === undefined ? undefined : pageOf(document, id);
  if (id === undefined || page === undefined) {
    return [];
  } else {
    const targets = await listTargets(id).catch((error: unknown) => {
      // The window closed as it was asked, say. The rest still gets labels.
      log.warn(`could not list what window ${id}'s page shows`, error);
      return [];
    });
    return targets
      .filter(({ link }) => link || !newWindow)
      .map(({ box, ref }) => ({
        centered: false,
        press: () => {
          pressTarget(id, ref, { newWindow }).catch((error) => {
            log.error(`could not press ${ref} in window ${id}`, error);
          });
        },
        x: page.x + box.x,
        y: page.y + box.y,
      }));
  }
};

const windowTargets = ({
  active,
  onPickWindow,
}: Pick<Props, "active" | "onPickWindow">): readonly Target[] =>
  titlesOf(document, active).map(({ element, id }) => ({
    centered: false,
    press: () => {
      onPickWindow(id);
    },
    x: element.getBoundingClientRect().x,
    y: element.getBoundingClientRect().y,
  }));

/** Labeled on the bottom edge, or a label would cover the icon in the bar. */
const controlTargets = (): readonly Target[] =>
  controlsOf(document).map((control) => ({
    centered: true,
    press: () => {
      // As the pointer does. With the focus on nothing, the window's page takes
      // it back, and a panel the press opened closes.
      control.focus();
      control.click();
    },
    x: control.getBoundingClientRect().x,
    y: control.getBoundingClientRect().bottom,
  }));

/** The layout as the browser reports it. */
const deskLayout: Layout = () => navigator.keyboard.getLayoutMap();

// The DOM's types don't have it yet.
declare global {
  // biome-ignore lint/style/useConsistentTypeDefinitions: declaration merging onto a built-in type is what `interface` is for and what a type alias cannot do
  interface Navigator {
    keyboard: { getLayoutMap: Layout };
  }
}

// The labels never take the pointer: a press goes to what is under one.
const layerStyles = css({
  inset: 0,
  pointerEvents: "none",
  position: "fixed",
  zIndex: "modal",
});

const hintStyles = css({
  backgroundColor: "accent",
  borderRadius: "sm",
  boxShadow: "sm",
  color: "background",
  fontSize: "overline",
  fontWeight: "bold",
  lineHeight: "tight",
  paddingBlock: 0.25,
  paddingInline: 1,
  position: "absolute",
  textTransform: "uppercase",
});

const centeredStyles = css({ translate: "0 -50%" });

const typedStyles = css({ opacity: "disabled" });
