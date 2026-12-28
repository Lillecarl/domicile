// The shell module guard-extension-sign-in.sh loads.
//
// Opens `?site=`'s /start, draws every browser window the desk lists, and
// closes the window of the sign-in at `step=close`, as the user would.
//
// It must be a domicile:// document: the browser binds WebViewGuestHost only
// for the shell's origin.
//
// Console output, which the engine writes to its log:
//
//   GUARD window step=… size=… popup=…  a sign-in's window: its size, and its
//                                       extension window, `null` for a window
//                                       the shell draws an address bar on
//   GUARD gone step=…                   a sign-in's window left the list
//
// The engine's document calls `HostShell` once the module loads.

export const HostShell = (_root, desktop) => {
  const site = new URLSearchParams(location.search).get("site");

  const drawn = new Set();
  // The sign-in windows listed now, by id.
  const signIns = new Map();
  desktop.addEventListener("browserwindowschanged", () => {
    const windows = desktop.browserWindows ?? [];
    for (const window of windows) {
      if (!drawn.has(window.id)) {
        drawn.add(window.id);
        const view = document.createElement("webview");
        view.style.inlineSize = "320px";
        view.style.blockSize = "200px";
        view.setAttribute("window", window.id);
        document.body.append(view);
      }
      if (
        window.url.startsWith(`${site}/sign-in?`) &&
        !signIns.has(window.id)
      ) {
        const step = new URL(window.url).searchParams.get("step");
        signIns.set(window.id, step);
        console.log(
          `GUARD window step=${step} size=${window.width}x${window.height} popup=${window.popupWindow}`,
        );
        if (step === "close") {
          // Once its page has loaded and been seen.
          setTimeout(() => {
            desktop.closeBrowserWindow(window.id);
          }, 2000);
        }
      }
    }
    for (const [id, step] of signIns) {
      if (!windows.some((window) => window.id === id)) {
        signIns.delete(id);
        console.log(`GUARD gone step=${step}`);
      }
    }
  });

  desktop.openBrowserWindow(`${site}/start`);
};
