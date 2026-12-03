// Shell for guard-extension-tab-partition.sh: one <webview> in its own
// partition, as an app's window is, showing `?src=` with `as=app`, and every
// browser window the engine lists beside it, each logged with its partition.
//
// Console output, which the engine writes to its log:
//
//   GUARD window as=… partition=…   a browser window appeared in the list
//
// Loaded on a domicile:// page, the only origin WebViewGuestHost is bound for.
// Domicile calls `HostShell` once the module loads.

export const HostShell = (_root, desktop) => {
  /**
   * Reads a required query parameter. No default, so a misconfigured run fails.
   */
  const required = (parameters, name) => {
    const value = parameters.get(name);
    if (value === null) {
      throw new Error(`guard-extension-tab-partition: ?${name}= is required`);
    } else {
      return value;
    }
  };

  const parameters = new URLSearchParams(location.search);
  const src = new URL(required(parameters, "src"));
  src.searchParams.set("as", "app");

  /** A <webview> with an explicit size, beside the others. */
  const view = () => {
    const made = document.createElement("webview");
    made.style.inlineSize = "320px";
    made.style.blockSize = "200px";
    return made;
  };

  // A window is shown once, and logged once its address is known.
  const shown = new Set();
  const logged = new Set();
  desktop.addEventListener("browserwindowschanged", () => {
    for (const window of desktop.browserWindows ?? []) {
      if (!shown.has(window.id)) {
        shown.add(window.id);
        const made = view();
        // Before the view enters the document, which reads it once.
        made.setAttribute("window", window.id);
        document.body.append(made);
      }
      if (window.url.startsWith("http") && !logged.has(window.id)) {
        logged.add(window.id);
        const as = new URL(window.url).searchParams.get("as");
        console.log(
          `GUARD window as=${as} partition=${window.partition || "none"}`,
        );
      }
    }
  });

  // The app: its partition is set before the view enters the document, and
  // `src` after, which requests the guest.
  const app = view();
  app.setAttribute("partition", "persist:guard-app");
  document.body.append(app);
  app.setAttribute("src", src.href);
};
