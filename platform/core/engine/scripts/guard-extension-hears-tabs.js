// The shell module guard-extension-hears-tabs.sh loads: draws every browser
// window the desk lists, the first on the left half, where the guard presses,
// and the rest on the right, and gives the focus to a window that asks for it.
//
// Console lines, which the engine writes to its log:
//
//   GUARD shell-loaded           this module ran
//   GUARD installed              the fixture's row arrived, badged: it is
//                                installed and its listeners are registered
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
        // An explicit size: a replaced element with `auto` size takes its
        // intrinsic 300x150. `window` is set before attaching, since the
        // element reads it once, on asking for a guest.
        const view = document.createElement("webview");
        view.style.position = "absolute";
        view.style.insetBlockStart = "0";
        view.style.insetInlineStart = drawn.size === 0 ? "0" : "50%";
        view.style.inlineSize = "50%";
        view.style.blockSize = "100%";
        view.style.border = "0";
        view.setAttribute("window", window.id);
        view.addEventListener("domicile-focus-request", () => {
          view.focus();
        });
        drawn.add(window.id);
        root.append(view);
      }
    }
  });

  // The fixture's name, from its manifest.
  const FIXTURE = "Domicile hears-tabs guard";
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
