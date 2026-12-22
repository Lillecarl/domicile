import { Input } from "@domicile-desktop/sdk-component-library/Input";
import { Kbd } from "@domicile-desktop/sdk-component-library/Kbd";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/ssr/MagnifyingGlass";
import { useEffect, useRef } from "react";

type Props = {
  query: string;
  onQuery: (query: string) => void;
};

/** Finds settings. `/` or Ctrl+F goes to it, and Escape clears it. */
export const SearchField = ({ onQuery, query }: Props) => {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isSearchKey(event)) {
        event.preventDefault();
        input.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  return (
    <Input
      aria-label="Search settings"
      onChange={(event) => {
        onQuery(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onQuery("");
        }
      }}
      placeholder="Search settings"
      prefixIcon={<MagnifyingGlassIcon />}
      ref={input}
      size="sm"
      suffixIcon={query === "" ? <Kbd>/</Kbd> : undefined}
      type="search"
      value={query}
    />
  );
};

/** `/` outside a text field, or Ctrl+F anywhere. */
const isSearchKey = (event: KeyboardEvent): boolean =>
  (event.key === "f" && event.ctrlKey) ||
  (event.key === "/" &&
    !(event.target instanceof HTMLInputElement) &&
    !(event.target instanceof HTMLTextAreaElement));
