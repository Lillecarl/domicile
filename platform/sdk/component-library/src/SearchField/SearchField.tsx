import { shortcutKey } from "@domicile-desktop/sdk/shortcut-key";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/ssr/MagnifyingGlass";
import { useEffect, useEffectEvent, useRef } from "react";
import { flushSync } from "react-dom";

import { css } from "../../styled-system/css";
import { Input } from "../Input/Input";
import { Kbd } from "../Kbd/Kbd";
import "../stylesheet";

type Props = {
  /** Whether `/` and Ctrl+F go to it: for the one search a window has. */
  hotkey?: boolean | undefined;
  /** Its name, such as "Search history". */
  label: string;
  /** Shows the field, for a key that goes to it while it is hidden. */
  onReveal?: (() => void) | undefined;
  onSearch: (search: string) => void;
  /** What it shows while empty, unless its name says enough. */
  placeholder?: string | undefined;
  search: string;
};

/**
 * Searches the page or list it heads. Escape empties it, or leaves it when it
 * is empty.
 */
export const SearchField = ({
  hotkey = false,
  label,
  onReveal,
  onSearch,
  placeholder = label,
  search,
}: Props) => {
  const input = useRef<HTMLInputElement>(null);
  const reveal = useEffectEvent(() => {
    if (input.current?.checkVisibility() === false) {
      flushSync(() => onReveal?.());
    }
  });
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (isSearchKey(event)) {
        event.preventDefault();
        reveal();
        input.current?.focus();
        input.current?.select();
      }
    };
    if (hotkey) {
      document.addEventListener("keydown", focusSearch);
    }
    return () => {
      document.removeEventListener("keydown", focusSearch);
    };
  }, [hotkey]);
  return (
    <div className={rootStyles}>
      <Input
        aria-label={label}
        clearable
        enterKeyHint="search"
        onChange={(event) => {
          onSearch(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            if (search === "") {
              event.currentTarget.blur();
            } else {
              onSearch("");
            }
          }
        }}
        placeholder={placeholder}
        prefixIcon={<MagnifyingGlassIcon />}
        ref={input}
        role="searchbox"
        spellCheck={false}
        suffixIcon={hotkey && search === "" ? <Kbd>/</Kbd> : undefined}
        value={search}
      />
    </div>
  );
};

/** `/` outside a text field, or Ctrl+F anywhere. */
const isSearchKey = (event: KeyboardEvent): boolean =>
  (shortcutKey(event) === "f" && (event.ctrlKey || event.metaKey)) ||
  (event.key === "/" &&
    !(event.target instanceof HTMLTextAreaElement) &&
    !(
      event.target instanceof HTMLInputElement &&
      !UNTYPED.has(event.target.type)
    ));

/** The inputs that take no text, so `/` isn't typed into them. */
const UNTYPED: ReadonlySet<string> = new Set(["checkbox", "radio", "range"]);

// Words the size of the lists it stands over, in a full-size field.
const rootStyles = css({
  "& [data-control]": { fontSize: "ui" },
  "& > *": { inlineSize: "100%" },
});
