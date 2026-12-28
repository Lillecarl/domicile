import { useCallback, useState } from "react";

/**
 * How long a new question takes no yes, as long as Chrome's own dialogs do. A
 * page can have its user double-click where the button will be: the first click
 * opens the question, and the second would answer it unread.
 */
const UNREAD_MS = 500;

/**
 * Whether `question` came up too lately to have been read, asked as the user
 * says yes. Another question in its place counts from then.
 */
export const useUnread = (question: object | string): (() => boolean) => {
  const [asked, setAsked] = useState(() => ({ at: Date.now(), question }));
  if (asked.question !== question) {
    setAsked({ at: Date.now(), question });
  }
  const { at } = asked;
  // Either way, as the clock can be set back while it asks.
  return useCallback(() => Math.abs(Date.now() - at) < UNREAD_MS, [at]);
};
