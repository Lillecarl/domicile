// A browser window from its toolbar down: the page, and all the engine leaves
// a shell to draw over it. Everything is plain elements for a shell's
// stylesheet: `[data-toolbar]`, `[data-page]`, `[data-find]`,
// `[data-problem]`, `[data-menu]` and `QuestionForm`'s.

import { BrowserCommand } from "@domicile-desktop/manganese-browser/browser-command";
import { useAppWindowState } from "@domicile-desktop/manganese-browser/useAppWindowState";
import { usePageFullscreen } from "@domicile-desktop/manganese-browser/usePageFullscreen";
import type { PageProblem } from "@domicile-desktop/manganese-browser/usePageProblem";
import { usePageProblem } from "@domicile-desktop/manganese-browser/usePageProblem";
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import type { ReactNode } from "react";
import { useState } from "react";

import { useDesk } from "./desk";
import type { PageWindow } from "./open-window";
import { PageFiles } from "./PageFiles";
import { PageView } from "./PageView";
import { usePageKeys, useShownPageMenu } from "./page-commands";
import { problemWords } from "./page-problem";
import type { PageState } from "./page-state";
import { usePageState } from "./page-state";
import { privateMark } from "./private-mark";
import { QuestionForm } from "./QuestionForm";
import { ShownMenuList } from "./ShownMenuList";
import { useKeyboardBack } from "./useKeyboardBack";
import { usePageQuestion } from "./usePageQuestion";

type Props = {
  window: PageWindow;
  /** The window's own controls, left off an app's window and a fullscreen one. */
  toolbar: (page: PageState) => ReactNode;
  fullscreen: boolean;
  onFullscreen: (fullscreen: boolean) => void;
  resizing: boolean;
  seen: boolean;
  /** The display a file picker opens on. */
  screen: string | undefined;
};

export const PagePane = ({
  fullscreen,
  onFullscreen,
  resizing,
  screen,
  seen,
  toolbar,
  window,
}: Props) => {
  // `null` is React's value for a ref with no element.
  const [view, setView] = useState<HTMLWebViewElement | null>(null);
  // The page and the views its app lays over it, whose file requests bubble.
  const [pages, setPages] = useState<HTMLDivElement | null>(null);
  const active = useDesk().active?.id === window.id;
  const page = usePageState(view);
  const problem = usePageProblem(view);
  const question = usePageQuestion(window.ref, view);
  const menu = useShownPageMenu(view, window.page);
  const [finding, setFinding] = useState(false);
  // A stand-in for the engine's element, as on the website, has no answer yet
  // as it mounts.
  usePageFullscreen(view, fullscreen, (now: boolean | undefined) => {
    onFullscreen(now === true);
  });
  useAppWindowState(useDomicile(), window.ref, fullscreen, onFullscreen);
  useKeyboardBack(
    window.id,
    menu !== undefined || question !== undefined,
    seen,
  );
  usePageKeys(view, (command) => {
    if (command === BrowserCommand.Find) {
      setFinding(true);
    } else if (command === BrowserCommand.FocusAddress) {
      page.askForAddress();
    }
  });
  const mark = privateMark(window.isPrivate);
  return (
    <>
      {window.page.isApp || fullscreen ? undefined : (
        <div {...mark} data-toolbar="">
          {toolbar(page)}
        </div>
      )}
      <div {...mark} data-page="" ref={setPages}>
        <PageView
          onView={setView}
          resizing={resizing}
          seen={seen}
          window={window}
        />
        {problem === undefined ? undefined : (
          <Problem
            onProceed={() => {
              view?.proceedPastWarning();
            }}
            onReload={page.reload}
            problem={problem}
          />
        )}
        {finding && view !== null ? (
          <Find
            onDone={() => {
              setFinding(false);
              view.stopFinding();
              view.focus();
            }}
            view={view}
          />
        ) : undefined}
        {menu === undefined ? undefined : <ShownMenuList menu={menu} />}
        {question === undefined ? undefined : (
          <QuestionForm
            active={active}
            // A new form per question, so each starts empty.
            key={question.key ?? question.title}
            question={question}
          />
        )}
        <PageFiles pages={pages} screen={screen} />
      </div>
    </>
  );
};

type ProblemProps = {
  problem: PageProblem;
  onReload: () => void;
  onProceed: () => void;
};

const Problem = ({ onProceed, onReload, problem }: ProblemProps) => {
  const { message, title } = problemWords(problem);
  return (
    <section data-problem="">
      <h2>{title}</h2>
      <p>{message}</p>
      <button onClick={onReload} type="button">
        Try again
      </button>
      {problem.kind !== "gone" && problem.canProceed ? (
        <button onClick={onProceed} type="button">
          Continue anyway
        </button>
      ) : undefined}
    </section>
  );
};

type FindProps = { view: HTMLWebViewElement; onDone: () => void };

/** Enter goes to the next match, and Escape is done. */
const Find = ({ onDone, view }: FindProps) => {
  const [text, setText] = useState("");
  return (
    <form
      data-find=""
      onSubmit={(event) => {
        event.preventDefault();
        view.find(text, false);
      }}
    >
      <input
        aria-label="Find in page"
        onChange={(event) => {
          setText(event.target.value);
          view.find(event.target.value, false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onDone();
          }
        }}
        placeholder="Find in page"
        ref={focused}
        value={text}
      />
      <button onClick={onDone} type="button">
        Done
      </button>
    </form>
  );
};

const focused = (element: HTMLInputElement | null): void => {
  element?.focus();
};
