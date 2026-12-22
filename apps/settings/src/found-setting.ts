// The setting a search result opened, which its row marks as it arrives.

import { createContext, useContext } from "react";

/** The title of the setting a search result opened. */
export const FoundSetting = createContext<string | undefined>(undefined);

/** Marks the row titled `title`, and scrolls to it, if search opened it. */
export const useFound = (title: string) =>
  useContext(FoundSetting) === title
    ? { "data-found": "", ref: scrollToRow }
    : {};

const scrollToRow = (row: HTMLElement | null) => {
  row?.scrollIntoView({ block: "center" });
};
