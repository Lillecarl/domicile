// The shell module guard-extension-focus-names-desk.sh loads: every browser
// window the desk lists, full size, focused as it is drawn, as a window
// opened from the launcher is.
//
// Console lines, which the engine writes to its log:
//
//   GUARD shell-loaded         this module ran
//   GUARD installed            the fixture's row arrived, badged: its
//                              listeners are added
//   GUARD window id=…          a browser window was drawn and focused
//
// The engine's document calls `HostShell` once the module loads.

export const HostShell = (root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const drawn = new Set();
  desktop.addEventListener("browserwindowschanged", () => {
    for (const window of desktop.browserWindows ?? []) {
      if (!drawn.has(window.id)) {
        drawn.add(window.id);
        // An explicit size: a replaced element with `auto` size takes its
        // intrinsic 300x150. `window` is set before attaching, since the
        // element reads it once, on asking for a guest.
        const view = document.createElement("webview");
        view.style.position = "absolute";
        view.style.inset = "0";
        view.style.inlineSize = "100%";
        view.style.blockSize = "100%";
        view.style.border = "0";
        view.setAttribute("window", window.id);
        root.append(view);
        view.focus();
        say(`window id=${window.id}`);
      }
    }
  });

  // The fixture's name, from its manifest.
  const FIXTURE = "Domicile extension-focus-names-desk guard";
  let installed = false;
  desktop.addEventListener("extensionschanged", () => {
    const badged = (desktop.extensions ?? []).some(
      (extension) => extension.name === FIXTURE && extension.badgeText === "on",
    );
    if (!installed && badged) {
      installed = true;
      say("installed");
    }
  });

  say("shell-loaded");
};
