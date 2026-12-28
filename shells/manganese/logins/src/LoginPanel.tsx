/// <reference types="@domicile-desktop/sdk-react/elements" />

import type { Keyboard } from "@domicile-desktop/sdk/desktop/keyboard";
import { logger } from "@domicile-desktop/sdk/logger";
import type { WebViewLogin } from "@domicile-desktop/sdk/webview-element";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { ModalDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { AppWindowIcon } from "@phosphor-icons/react/dist/ssr/AppWindow";
import type { RefObject } from "react";
import { useEffect, useRef } from "react";

import { css } from "../styled-system/css";
import { EMPTY_PAGE, readyToAsk } from "./ask-view";
import type { FoundLogin } from "./find-login";
import { loginPageStyle } from "./login-page-style";
import { FILL_IN, loginRequest } from "./login-request";
import type { LoginApp } from "./useLogins";

type Props = {
  app: LoginApp;
  keyboard: Keyboard;
  /** Whether to ask. Off, it is closed and its page only stays. */
  live: boolean;
  login: FoundLogin;
  onCancel: () => void;
  onLogin: (login: WebViewLogin) => void;
  profile: string | undefined;
  screen: string;
};

const log = logger("logins");

/** The key that closes the panel. */
const CANCEL_CHORD = "Escape";

/** The app's icon's size in pixels, beside the title and the line under it. */
const ICON_SIZE = 36;

/**
 * An app's login form, for the user's password manager to fill from its own
 * menu, or the user to type in.
 */
export const LoginPanel = ({
  app,
  keyboard,
  live,
  login,
  onCancel,
  onLogin,
  profile,
  screen,
}: Props) => {
  const view = useRef<HTMLWebViewElement>(null);

  // The form's page has the keyboard, and keeps the keys it isn't asked for.
  useEffect(() => {
    if (live) {
      keyboard.grab(CANCEL_CHORD);
      const stop = keyboard.on("shortcut", ({ chord }) => {
        if (chord === CANCEL_CHORD) {
          onCancel();
        }
      });
      return () => {
        stop();
        keyboard.ungrab(CANCEL_CHORD);
      };
    } else {
      return undefined;
    }
  }, [keyboard, live, onCancel]);

  return (
    <ModalDialog
      closeButton={false}
      footer={
        <>
          <p className={noteStyles}>You can also type it here.</p>
          <Button onClick={onCancel} variant="outline">
            Cancel
          </Button>
          <Button
            onClick={() => {
              pressFillIn(view.current);
            }}
            variant="accent"
          >
            {FILL_IN}
          </Button>
        </>
      }
      initialFocus={view}
      keepMounted
      onOpenChange={(open) => {
        if (!open) {
          onCancel();
        }
      }}
      open={live}
      screen={screen}
      title={
        <span className={titleStyles}>
          <AppIcon icon={app.icon} />
          <span className={titleTextStyles}>
            <span>{`Sign in to ${app.name}`}</span>
            <span className={sourceStyles}>
              {login.site === undefined
                ? "Your password manager fills this for the app"
                : `Uses your login for ${login.site}`}
            </span>
          </span>
        </span>
      }
    >
      <LoginPage
        live={live}
        login={login}
        name={app.name}
        onLogin={onLogin}
        profile={profile}
        view={view}
      />
    </ModalDialog>
  );
};

/** The app's icon, else a generic window. */
const AppIcon = ({ icon }: { icon: string | undefined }) =>
  icon === undefined ? (
    <AppWindowIcon size={ICON_SIZE} />
  ) : (
    <img alt="" height={ICON_SIZE} src={icon} width={ICON_SIZE} />
  );

/** The form itself: a page of its own, so the password manager can fill it. */
const LoginPage = ({
  live,
  login,
  name,
  onLogin,
  profile,
  view,
}: Pick<Props, "live" | "login" | "onLogin" | "profile"> & {
  name: string;
  view: RefObject<HTMLWebViewElement | null>;
}) => {
  const label = useRef<HTMLSpanElement>(null);
  const field = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const page = view.current;
    if (page === null || label.current === null || field.current === null) {
      throw new Error("the page that asks for a login is not drawn");
    } else if (live) {
      const style = loginPageStyle({
        field: field.current,
        label: label.current,
      });
      const off = new AbortController();
      const { signal } = off;
      readyToAsk(page, signal)
        .then(() => page.askForLogin(loginRequest(login, name, style)))
        .then((filled) => {
          if (filled !== null && !signal.aborted) {
            onLogin(filled);
          }
        })
        .catch((error: unknown) => {
          if (!signal.aborted) {
            log.error("could not ask for a login:", error);
          }
        });
      return () => {
        off.abort();
      };
    } else {
      return undefined;
    }
  }, [live, login, name, onLogin, view]);

  return (
    <div className={pageStyles} data-domicile-private="">
      <span aria-hidden className={labelSampleStyles} ref={label} />
      <span aria-hidden className={fieldSampleStyles} ref={field} />
      <webview
        className={viewStyles}
        profile={profile}
        ref={view}
        src={EMPTY_PAGE}
      />
    </div>
  );
};

/** Presses the form's own button, which answers with what it holds. */
const pressFillIn = (view: HTMLWebViewElement | null): void => {
  if (view === null) {
    throw new Error("the page that asks for a login is not drawn");
  } else {
    view.clickMatch("button").catch((error: unknown) => {
      log.error("could not submit the login form:", error);
    });
  }
};

const titleStyles = css({ alignItems: "center", display: "flex", gap: 3 });

const titleTextStyles = css({
  display: "flex",
  flexDirection: "column",
  minInlineSize: 0,
});

const sourceStyles = css({
  color: "muted",
  fontSize: "ui",
  fontWeight: "normal",
});

// Opposite the buttons, as the mail picker's asker is.
const noteStyles = css({
  color: "muted",
  fontSize: "ui",
  margin: 0,
  marginInlineEnd: "auto",
});

const pageStyles = css({ position: "relative" });

// Tall enough for the password manager's menu to open under the last field.
const viewStyles = css({
  blockSize: 72,
  borderStyle: "none",
  display: "block",
  inlineSize: "full",
});

// Never seen: the page copies their computed styles.
const labelSampleStyles = css({
  backgroundColor: "card",
  color: "muted",
  fontFamily: "sans",
  fontSize: "ui",
  fontWeight: "medium",
  lineHeight: "snug",
  position: "absolute",
  rowGap: 1.5,
  visibility: "hidden",
});

const fieldSampleStyles = css({
  backgroundColor: "background",
  blockSize: 9,
  border: "1px solid {colors.border}",
  borderRadius: "lg",
  color: "foreground",
  fontFamily: "sans",
  fontSize: "ui",
  outlineColor: "accent",
  paddingInline: 3,
  position: "absolute",
  visibility: "hidden",
});
