// The shell module guard-webview-empty-window.sh loads: one browser window,
// and each window its page opens, drawn a second after it is listed.
//
// The wait is the point: the new window's address is a download, or a link for
// an application, so it asks the shell before any <webview> shows it.
//
//   ?src=<url>     the page of the first window
//   ?pick=<path>   where a download is saved, relative to home
//
// Console output, which the engine writes to its log:
//
//   GUARD shell-loaded            the module ran
//   GUARD window-listed           a page's new window is in the desk's list
//   GUARD window-drawn            it is in a <webview>
//   GUARD file-chooser name=…     it asked where to save
//   GUARD external-app url=…      it asked to open an application
//   GUARD window-left             it left the list
//
// The engine's document calls `HostShell` once the module loads.

const DRAWN_AFTER_MS = 1000;

export const HostShell = (_root, desktop) => {
  const parameters = new URLSearchParams(location.search);

  /** Reads a required query parameter, so a misconfigured guard fails. */
  const required = (name) => {
    const value = parameters.get(name);
    if (value === null) {
      throw new Error(`guard-webview-empty-window: ?${name}= is required`);
    } else {
      return value;
    }
  };

  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  // Sized rather than stretched between insets: a <webview> is a replaced
  // element, 300x150 unless told otherwise.
  const viewFilling = () => {
    const view = document.createElement("webview");
    view.style.position = "absolute";
    view.style.inset = "0";
    view.style.inlineSize = "100%";
    view.style.blockSize = "100%";
    view.style.border = "0";
    return view;
  };

  // This document's own `<webview src>` is in no list, so every listed window
  // is one a page opened.
  const views = new Map();
  desktop.addEventListener("browserwindowschanged", () => {
    const listed = new Set(
      (desktop.browserWindows ?? []).map((window) => window.id),
    );
    for (const id of listed) {
      if (!views.has(id)) {
        say("window-listed");
        const view = viewFilling();
        view.setAttribute("window", id);
        views.set(id, view);
        setTimeout(() => {
          if (views.has(id)) {
            document.body.append(view);
            say("window-drawn");
          }
        }, DRAWN_AFTER_MS);
      }
    }
    for (const [id, view] of views) {
      if (!listed.has(id)) {
        views.delete(id);
        view.remove();
        say("window-left");
      }
    }
  });

  document.addEventListener("domicile-file-chooser", (event) => {
    event.preventDefault();
    say(`file-chooser name=${event.suggestedName}`);
    event.choose([required("pick")]);
  });
  document.addEventListener("domicile-external-app", (event) => {
    event.preventDefault();
    say(`external-app url=${event.url}`);
    event.open(false);
  });

  document.body.style.margin = "0";
  // Set `src` after attaching: it requests a guest, which needs a frame.
  const view = viewFilling();
  document.body.append(view);
  view.setAttribute("src", required("src"));

  say("shell-loaded");
};
