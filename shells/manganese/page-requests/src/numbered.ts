/**
 * A page's request with its serial number, so a new request remounts its
 * dialog instead of keeping the last one's input. The browser can withdraw one
 * and send the next before React draws the gap.
 */
export type Numbered<Request> = Request & { serial: number };
