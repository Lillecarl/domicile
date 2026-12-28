// Shell for guard-extension-create-tab.sh: draws every browser window the
// engine lists, and never focuses one.
//
// Loaded on a domicile:// page, the only origin WebViewGuestHost is bound for.
// Domicile calls `HostShell` once the module loads.

export const HostShell = (root, desktop) => {
  const shown = new Set();
  desktop.addEventListener("browserwindowschanged", () => {
    for (const { id } of desktop.browserWindows ?? []) {
      if (!shown.has(id)) {
        shown.add(id);
        const view = document.createElement("webview");
        // An explicit size: `auto` is the intrinsic 300x150.
        view.style.inlineSize = "320px";
        view.style.blockSize = "200px";
        // Before the view enters the document, which reads it once.
        view.setAttribute("window", id);
        root.append(view);
      }
    }
  });
};
