import { WEBVIEW_LOADING_CHANGE_EVENT } from "@domicile-desktop/sdk/webview-element";

/**
 * Messages' unread conversations in its list. Muted ones are left out, as
 * Messages leaves them out of its notifications. The attributes are the ones
 * Google's own end-to-end tests read.
 */
export const UNREAD_CONVERSATIONS =
  '[data-e2e-is-unread="true"]:not([data-e2e-is-muted="true"])';

/**
 * How long after a page gave no count it is asked again: a second, doubling
 * with each miss in a row up to half a minute, as a page that just opened or
 * navigated soon answers. Only a page that gave none waits: a count that
 * changes is heard as it changes.
 */
const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 30_000;

/**
 * Calls `run` once, after the `misses`th miss in a row, unless the returned
 * function is called.
 */
const afterAWhile = (run: () => void, misses: number) => {
  const timer = setTimeout(
    () => {
      run();
    },
    Math.min(FIRST_RETRY_MS * 2 ** (misses - 1), LAST_RETRY_MS),
  );
  return () => {
    clearTimeout(timer);
  };
};

/** Logs a count the page did not give; it is asked again a while later. */
const logMissed = (error: unknown) => {
  // biome-ignore lint/suspicious/noConsole: surfacing a missed read
  console.warn("Google Messages gave no unread count", error);
};

/**
 * Asks how many elements in Messages' page match `selector` once that is no
 * longer `count`, as a `<webview>`'s or a browser window's `nextMatchCount`
 * answers: at once when it already differs, else when the page changes it.
 */
export type NextMatchCount = (
  selector: string,
  count: number,
) => Promise<number>;

/**
 * Follows Messages' unread conversations with `nextMatchCount`: calls
 * `onCount` with the count now, then each time the page changes it. Nothing
 * runs while the count stands still. A page that gives no count, as when it
 * navigates, is asked again soon, then less often while it still gives none.
 * Returns what stops it.
 */
export const watchUnreadWith = (
  nextMatchCount: NextMatchCount,
  onCount: (count: number) => void,
  retry: typeof afterAWhile = afterAWhile,
  onMissed: typeof logMissed = logMissed,
): (() => void) => {
  const state = { misses: 0, stopped: false };
  // A local, not a property of `state`: a function the caller handed in,
  // called through an object's property, is one the security gate can't
  // follow.
  let cancel: (() => void) | undefined;
  const follow = (count: number) => {
    // A promise either way: a view with no page yet throws rather than
    // rejecting.
    new Promise<number>((resolve) => {
      resolve(nextMatchCount(UNREAD_CONVERSATIONS, count));
    }).then(
      (next) => {
        if (state.stopped) {
          return;
        } else if (next === count) {
          // Never asked again at once for the same count, or a page that
          // answered wrongly would spin.
          missed(
            new Error(`the page answered the count it was given, ${count}`),
          );
        } else {
          state.misses = 0;
          // Asked again first, so a listener that throws stops nothing; its
          // error is logged, not left unhandled.
          follow(next);
          try {
            onCount(next);
          } catch (error) {
            onMissed(error);
          }
        }
      },
      (error: unknown) => {
        if (!state.stopped) {
          missed(error);
        }
      },
    );
  };
  const missed = (error: unknown) => {
    onMissed(error);
    state.misses += 1;
    cancel = retry(() => {
      cancel = undefined;
      follow(-1);
    }, state.misses);
  };
  // -1 is no count, so the first answer is the count now.
  follow(-1);
  return () => {
    state.stopped = true;
    cancel?.();
  };
};

/**
 * Follows Messages' unread conversations in its page, as
 * {@link watchUnreadWith} does, from when the page finishes loading, and
 * again from each later load. Returns what stops it.
 */
export const watchUnread = (
  view: HTMLWebViewElement,
  onCount: (count: number) => void,
  retry: typeof afterAWhile = afterAWhile,
  onMissed: typeof logMissed = logMissed,
): (() => void) => {
  // A local, as watchUnreadWith's `cancel` is.
  let stop: (() => void) | undefined;
  const start = () => {
    stop?.();
    stop = watchUnreadWith(
      (selector, count) => view.nextMatchCount(selector, count),
      onCount,
      retry,
      onMissed,
    );
  };
  const loaded = () => {
    if (!view.loading) {
      start();
    }
  };
  view.addEventListener(WEBVIEW_LOADING_CHANGE_EVENT, loaded);
  // A page that loaded before this started is followed now.
  if (view.url !== "") {
    loaded();
  }
  return () => {
    view.removeEventListener(WEBVIEW_LOADING_CHANGE_EVENT, loaded);
    stop?.();
  };
};
