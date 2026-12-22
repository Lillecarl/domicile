import { AnimatedCaretIcon } from "@domicile-desktop/sdk-component-library/AnimatedCaretIcon";
import { AnimatedCloseIcon } from "@domicile-desktop/sdk-component-library/AnimatedCloseIcon";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { Input } from "@domicile-desktop/sdk-component-library/Input";
import type { KeyboardEvent, Ref } from "react";
import { useState } from "react";

import { css } from "../styled-system/css";
import { hstack } from "../styled-system/patterns";
import type { FindResult } from "./useFindResult";
import { useFindResult } from "./useFindResult";

/** The accessible name of the bar and its box. */
const NAME = "Find in page";

type Props = {
  /** Ends the find. */
  onClose: () => void;
  /**
   * Finds the next match of `text`, or the previous one when `backward`.
   * `""` ends the find.
   */
  onFind: (text: string, backward: boolean) => void;
  /**
   * The search box, which takes the window's keyboard focus while the bar is
   * open. See `BrowserWindow`.
   */
  ref?: Ref<HTMLInputElement> | undefined;
  /**
   * The page it finds in, whose match count it shows. Read here, so a new
   * count redraws only the bar.
   */
  view: HTMLWebViewElement | null;
};

/**
 * A browser window's find bar, drawn over its page.
 *
 * Behaves like Chrome's: finds as you type, Enter and Shift+Enter step through
 * matches, Escape closes. The count comes from the browser, since it covers
 * cross-site frames.
 */
export const FindBar = ({ onClose, onFind, ref, view }: Props) => {
  const found = useFindResult(view);
  const [text, setText] = useState("");
  const nothingToStep = found.matches === 0;

  const pressed = (event: KeyboardEvent) => {
    switch (event.key) {
      case "Enter": {
        event.preventDefault();
        if (text !== "") {
          onFind(text, event.shiftKey);
        }
        break;
      }
      case "Escape": {
        // Stops the search input's default clear-on-Escape, which would end
        // and restart the find before closing.
        event.preventDefault();
        onClose();
        break;
      }
      default: {
        break;
      }
    }
  };

  return (
    <search aria-label={NAME} className={barStyles}>
      <Input
        aria-label={NAME}
        onChange={(event) => {
          setText(event.target.value);
          onFind(event.target.value, false);
        }}
        onKeyDown={pressed}
        ref={ref}
        rounded
        size="sm"
        spellCheck={false}
        suffixIcon={
          text === "" ? undefined : (
            <span aria-hidden className={countStyles}>
              {`${found.activeMatch.toString()}/${found.matches.toString()}`}
            </span>
          )
        }
        type="search"
        value={text}
      />
      {/* Always mounted: a screen reader misses a status that arrives full. */}
      <span className={statusStyles} role="status">
        {countWords(text, found)}
      </span>
      <Button
        disabled={nothingToStep}
        label="Previous match"
        onClick={() => {
          onFind(text, true);
        }}
        rounded
        size="sm"
        variant="ghost"
      >
        <AnimatedCaretIcon pointing="up" size={16} />
      </Button>
      <Button
        disabled={nothingToStep}
        label="Next match"
        onClick={() => {
          onFind(text, false);
        }}
        rounded
        size="sm"
        variant="ghost"
      >
        <AnimatedCaretIcon pointing="down" size={16} />
      </Button>
      <Button
        label="Close find bar"
        onClick={onClose}
        rounded
        size="sm"
        variant="ghost"
      >
        <AnimatedCloseIcon size={16} />
      </Button>
    </search>
  );
};

/** The count in words, for a screen reader. */
const countWords = (
  text: string,
  { activeMatch, matches }: FindResult,
): string => {
  if (text === "") {
    return "";
  } else {
    return matches === 0
      ? "No matches"
      : `${activeMatch.toString()} of ${matches.toString()} matches`;
  }
};

const statusStyles = css({ srOnly: true });

// In the page's top inline-end corner, as in Chrome, styled like the zoom
// indicator.
const barStyles = hstack({
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "lg",
  boxShadow: "lifted",
  gap: 1,
  insetBlockStart: 2,
  insetInlineEnd: 4,
  padding: 1.5,
  position: "absolute",
});

// Fixed-width digits, so the bar does not shift as the count updates.
const countStyles = css({
  color: "muted",
  fontSize: "xs",
  fontVariantNumeric: "tabular-nums",
});
