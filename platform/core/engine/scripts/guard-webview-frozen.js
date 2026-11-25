// The shell for guard-webview-frozen.sh. It opens one browser window, draws it
// in a full-size <webview window>, then freezes the view and unfreezes it.
//
// - `?freeze=1` is the claim: the steps set `frozen`.
// - `?freeze=0` is the control: the same steps leave `frozen` alone.
//
// It logs to the console, which the engine writes to its log:
//
//   GUARD shell-loaded        this module ran
//   GUARD attached            the <webview> says which page it shows, so the
//                             window is attached
//   GUARD property=yes|no     whether the <webview> has `frozen`
//   GUARD freezing WxH        `?settle=` ms after attached; WxH is the view's
//                             box, which stays laid out while frozen
//   GUARD thawing             `?settle=` ms later
//   GUARD done                `?settle=` ms later
//
// The page logs its visibility itself; see guard-webview-hidden-server.py.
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
      throw new Error(`guard-webview-frozen: ?${name}= is required`);
    } else {
      return value;
    }
  };

  if (desktop === null || desktop === undefined) {
    throw new Error(
      "guard-webview-frozen: no desktop was handed to Shell, so this document" +
        " was not served by the forked engine",
    );
  }

  const parameters = new URLSearchParams(location.search);
  const src = required(parameters, "src");
  const freeze = required(parameters, "freeze") === "1";
  const settle = Number(required(parameters, "settle"));

  document.body.style.margin = "0";

  // Freezes the view, unfreezes it and ends, `settle` ms apart. The control
  // takes the same steps without touching `frozen`.
  const freezeThenThaw = (view) => {
    const box = view.getBoundingClientRect();
    say(`freezing ${Math.round(box.width)}x${Math.round(box.height)}`);
    if (freeze) {
      view.frozen = true;
    }
    setTimeout(() => {
      say("thawing");
      if (freeze) {
        view.frozen = false;
      }
      setTimeout(() => {
        say("done");
      }, settle);
    }, settle);
  };

  // A full-size <webview> for window `id`. `window` is set before the element
  // enters the document, when it asks for its page.
  const draw = (id) => {
    const view = document.createElement("webview");
    view.style.position = "absolute";
    view.style.inset = "0";
    view.style.border = "0";
    view.setAttribute("window", id);
    let attached = false;
    view.addEventListener("domicile-page-change", () => {
      if (!attached) {
        attached = true;
        say("attached");
        say(`property=${"frozen" in view ? "yes" : "no"}`);
        setTimeout(() => {
          freezeThenThaw(view);
        }, settle);
      }
    });
    document.body.append(view);
  };

  // The first list is empty, so this opens the window; the next one holds it.
  let listed = false;
  let drawn = false;
  desktop.addEventListener("browserwindowschanged", () => {
    const windows = desktop.browserWindows;
    if (windows === undefined) {
      throw new Error(
        "guard-webview-frozen: browserwindowschanged fired with no list",
      );
    }
    if (!listed) {
      listed = true;
      if (windows.length === 0) {
        desktop.openBrowserWindow(src);
      }
    }
    if (windows.length > 0 && !drawn) {
      drawn = true;
      draw(windows[0].id);
    }
  });

  say("shell-loaded");
};
