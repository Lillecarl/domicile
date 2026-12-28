import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type { WebViewLogin } from "@domicile-desktop/sdk/webview-element";
import { useCallback, useEffect, useState } from "react";

import { LoginPanel } from "./LoginPanel";
import { QuietLogin } from "./QuietLogin";
import type { Asking } from "./useLogins";
import { AskStage } from "./useLogins";

type Props = {
  /** The app whose login is asked for, or `undefined` for none. */
  asking: Asking | undefined;
  domicile: Pick<Domicile, "extensions" | "keyboard">;
  onCancel: () => void;
  onLogin: (login: WebViewLogin) => void;
  /** The password manager left the choice to the user. */
  onLeftToUser: () => void;
  /** The browser profile whose password manager fills it. */
  profile: string | undefined;
  /** The monitor to show on: the one with the keyboard. */
  screen: string;
};

/**
 * How long a page stays after its ask is over, in milliseconds. A manager says
 * nothing as it finishes: Bitwarden tells itself 250 ms after it fills, and
 * opens its menu on no page if the one it filled goes first.
 */
const SETTLE_MS = 1000;

/**
 * Asks the user's password manager for an app's login: unseen first when it
 * can fill one match alone, else in a panel.
 */
export const FillLogin = ({ asking, ...props }: Props) => {
  const { leave, pages } = usePages(asking);
  return pages.map(({ asked, id }) => (
    <AskPage
      asked={asked}
      id={id}
      key={id}
      live={asked === asking}
      onSettled={leave}
      {...props}
    />
  ));
};

/** A page a login is or was asked on. */
type Page = { asked: Asking; id: number };

/** The page of each ask: the one on, and those before until told to `leave`. */
const usePages = (asking: Asking | undefined) => {
  const [seen, setSeen] = useState<Asking | undefined>();
  const [next, setNext] = useState(0);
  const [pages, setPages] = useState<readonly Page[]>([]);
  if (asking !== seen) {
    setSeen(asking);
    if (asking !== undefined) {
      setNext(next + 1);
      setPages([...pages, { asked: asking, id: next }]);
    }
  }
  const leave = useCallback((id: number) => {
    setPages((all) => all.filter((page) => page.id !== id));
  }, []);
  return { leave, pages };
};

type AskPageProps = Omit<Props, "asking"> & {
  asked: Asking;
  id: number;
  /** Whether it is still asked, rather than left for the manager to finish. */
  live: boolean;
  onSettled: (id: number) => void;
};

const AskPage = ({
  asked,
  domicile,
  id,
  live,
  onCancel,
  onLeftToUser,
  onLogin,
  onSettled,
  profile,
  screen,
}: AskPageProps) => {
  useEffect(() => {
    if (live) {
      return undefined;
    } else {
      const settling = setTimeout(() => {
        onSettled(id);
      }, SETTLE_MS);
      return () => {
        clearTimeout(settling);
      };
    }
  }, [id, live, onSettled]);

  switch (asked.stage) {
    case AskStage.Quiet:
      return (
        <QuietLogin
          extensions={domicile.extensions}
          live={live}
          login={asked.login}
          manager={asked.manager}
          name={asked.app.name}
          onLeftToUser={onLeftToUser}
          onLogin={onLogin}
          profile={profile}
        />
      );
    case AskStage.Panel:
      return (
        <LoginPanel
          app={asked.app}
          keyboard={domicile.keyboard}
          live={live}
          login={asked.login}
          onCancel={onCancel}
          onLogin={onLogin}
          profile={profile}
          screen={screen}
        />
      );
  }
};
