// The shell module guard-worker-open-window.sh loads.
//
// Opens the web app at `?site=` in an app window, and draws every browser
// window the desk lists in a `<webview window>`, so its page loads.
//
// It must be a domicile:// document: the browser binds WebViewGuestHost only
// for the shell's origin.
//
// Console output, which the engine writes to its log:
//
//   GUARD window url=… app=…   a listed browser window, with its address when
//                              first listed with one and its app's id, or
//                              `none` for a window that is no app's
//
// The engine's document calls `HostShell` once the module loads.

export const HostShell = (_root, desktop) => {
  const site = new URLSearchParams(location.search).get("site");

  // What was drawn and logged, so each window is each once.
  const drawn = new Set();
  const logged = new Set();
  desktop.addEventListener("browserwindowschanged", () => {
    for (const window of desktop.browserWindows ?? []) {
      if (!drawn.has(window.id)) {
        drawn.add(window.id);
        const view = document.createElement("webview");
        view.style.inlineSize = "320px";
        view.style.blockSize = "200px";
        view.setAttribute("window", window.id);
        document.body.append(view);
      }
      if (!logged.has(window.id) && window.url !== "") {
        logged.add(window.id);
        console.log(
          `GUARD window url=${window.url} app=${window.isApp ? window.appId : "none"}`,
        );
      }
    }
  });

  desktop.openAppWindow(`${site}/app/`, "guard-app", "new");
};
