// The shell for guard-reopen-closed.sh. It opens one browser window at
// `?page=` with `?step=1`, which goes on to `?step=2` by itself, closes it,
// and restores it with restoreClosedBrowserWindow().
//
// - `?settle=` is the ms it waits after each step, so each load, close and
//   list has landed before the next.
// - `?negative=1` asks for the window while it is still open, and then only
//   closes it.
//
// It logs to the console, which the engine writes to its log:
//
//   GUARD shell-loaded     this module ran
//   GUARD closed           it closed the window at step 2
//   GUARD restored as=ID   restoreClosedBrowserWindow()'s answer, `none` for ""
//   GUARD listed           the restored window reached the list
//   GUARD again=ID         a second restore of the same window
//   GUARD private=ID       a restore of a closed private window
//   GUARD settled          the last step
//
// The page logs its step and history length itself; see
// guard-reopen-closed-server.py.
//
// Everything is inside `HostShell`, which Domicile's document calls once the
// module loads.

export const HostShell = (_root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  /**
   * Reads a required query parameter. A default would make a misinvoked guard
   * measure the wrong thing.
   */
  const required = (parameters, name) => {
    const value = parameters.get(name);
    if (value === null) {
      throw new Error(`guard-reopen-closed: ?${name}= is required`);
    } else {
      return value;
    }
  };

  const host = desktop;
  if (host === null || host === undefined) {
    throw new Error(
      "guard-reopen-closed: no desktop was handed to Shell, so this " +
        "document was not served by the forked engine",
    );
  }

  const parameters = new URLSearchParams(location.search);
  const page = required(parameters, "page");
  const settle = Number(required(parameters, "settle"));
  const negative = required(parameters, "negative") === "1";

  const later = (then) => {
    setTimeout(() => {
      then();
    }, settle);
  };
  const answered = (id) => (id === "" ? "none" : id);

  document.body.style.margin = "0";

  // A full-size <webview> for window `id`, as a shell draws one. `window` is
  // set before the element enters the document, when it asks for its page.
  const views = new Map();
  const draw = (id) => {
    const view = document.createElement("webview");
    view.style.position = "absolute";
    view.style.inset = "0";
    view.style.inlineSize = "100%";
    view.style.blockSize = "100%";
    view.style.border = "0";
    view.setAttribute("window", id);
    document.body.append(view);
    views.set(id, view);
  };
  const close = (id) => {
    host.closeBrowserWindow(id);
    views.get(id)?.remove();
    views.delete(id);
  };

  // Each step waits on the list for what it needs; `step` is the one waiting.
  let step = "open";
  let first = null;
  let restored = null;
  let closedPrivate = null;

  const finish = () => {
    step = "done";
    later(() => say("settled"));
  };

  const restorePrivate = () => {
    step = "private";
    host.openPrivateBrowserWindow(`${page}?step=p`);
  };

  // Draws the private window, and once it shows its page closes it and asks
  // for it back: one that showed none is kept nothing of whether private or
  // not.
  const closePrivate = (window) => {
    if (!views.has(window.id)) {
      draw(window.id);
    }
    if (window.url.endsWith("step=p")) {
      step = "closing-private";
      closedPrivate = window.id;
      later(() => {
        close(closedPrivate);
        later(async () => {
          say(
            `private=${answered(await host.restoreClosedBrowserWindow(closedPrivate))}`,
          );
          finish();
        });
      });
    }
  };

  const onList = (windows) => {
    if (step === "open") {
      step = "first";
      host.openBrowserWindow(`${page}?step=1`);
    } else if (step === "first" && windows[0] !== undefined) {
      const window = windows[0];
      if (!views.has(window.id)) {
        draw(window.id);
      }
      if (window.url.endsWith("step=2")) {
        step = "closing";
        first = window.id;
        later(async () => {
          if (negative) {
            say(
              `restored as=${answered(await host.restoreClosedBrowserWindow(first))}`,
            );
          }
          close(first);
          say("closed");
          if (negative) {
            finish();
          } else {
            later(async () => {
              step = "restoring";
              restored = answered(await host.restoreClosedBrowserWindow(first));
              say(`restored as=${restored}`);
              if (restored === "none") {
                restorePrivate();
              } else {
                onList(host.browserWindows ?? []);
              }
            });
          }
        });
      }
    } else if (step === "restoring") {
      if (windows.some((window) => window.id === restored)) {
        step = "again";
        say("listed");
        draw(restored);
        later(async () => {
          say(
            `again=${answered(await host.restoreClosedBrowserWindow(first))}`,
          );
          restorePrivate();
        });
      }
    } else if (step === "private") {
      const window = windows.find((each) => each.isPrivate);
      if (window !== undefined) {
        closePrivate(window);
      }
    }
  };

  host.addEventListener("browserwindowschanged", () => {
    onList(host.browserWindows ?? []);
  });

  say("shell-loaded");
};
