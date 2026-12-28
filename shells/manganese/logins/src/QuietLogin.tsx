/// <reference types="@domicile-desktop/sdk-react/elements" />

import { logger } from "@domicile-desktop/sdk/logger";
import type { WebViewLogin } from "@domicile-desktop/sdk/webview-element";
import { useEffect, useRef } from "react";

import { css } from "../styled-system/css";
import { EMPTY_PAGE } from "./ask-view";
import type { FoundLogin } from "./find-login";
import { loginRequest } from "./login-request";
import type { PasswordManager } from "./password-manager";
import type { QuietAsk } from "./quiet-login";
import { quietLogin } from "./quiet-login";

type Props = {
  extensions: QuietAsk["extensions"];
  /** Whether to ask. Off, its page only stays. */
  live: boolean;
  login: FoundLogin;
  manager: PasswordManager;
  /** The app's name. */
  name: string;
  onLeftToUser: () => void;
  onLogin: (login: WebViewLogin) => void;
  profile: string | undefined;
};

const log = logger("logins");

/**
 * Asks `manager` for `login` on a page nobody sees, which has the keyboard:
 * password managers fill the active tab.
 */
export const QuietLogin = ({
  extensions,
  live,
  login,
  manager,
  name,
  onLeftToUser,
  onLogin,
  profile,
}: Props) => {
  const view = useRef<HTMLWebViewElement>(null);

  useEffect(() => {
    const page = view.current;
    if (page === null) {
      throw new Error("the page that asks for a login is not drawn");
    } else if (live) {
      const off = new AbortController();
      const { signal } = off;
      page.focus();
      quietLogin({
        extensions,
        manager,
        request: loginRequest(login, name, ""),
        signal,
        view: page,
      })
        .then((filled) => {
          if (!signal.aborted) {
            if (filled === undefined) {
              onLeftToUser();
            } else {
              onLogin(filled);
            }
          }
        })
        .catch((error: unknown) => {
          if (!signal.aborted) {
            log.error("could not ask for a login unseen:", error);
            onLeftToUser();
          }
        });
      return () => {
        off.abort();
        page.blur();
      };
    } else {
      return undefined;
    }
  }, [extensions, live, login, manager, name, onLeftToUser, onLogin]);

  return (
    <webview
      aria-hidden
      className={viewStyles}
      data-domicile-private=""
      profile={profile}
      ref={view}
      src={EMPTY_PAGE}
    />
  );
};

// Laid out at a form's size, since a password manager skips hidden fields.
const viewStyles = css({
  blockSize: 80,
  borderStyle: "none",
  inlineSize: 80,
  insetBlockStart: 0,
  insetInlineStart: 0,
  opacity: 0,
  pointerEvents: "none",
  position: "fixed",
});
