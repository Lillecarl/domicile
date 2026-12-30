// The shell module guard-extension-private-windows.sh loads: draws every browser
// window the desk lists, side by side, and gives the focus to one that asks for
// it.
//
// Console lines, which the engine writes to its log:
//
//   GUARD shell-loaded           this module ran
//   GUARD installed              the row of the default profile's copy of the
//                                fixture arrived, badged: it is listening
//   GUARD listed private=…       a browser window was drawn, private or not
//   GUARD asked popup=…          an extension asked for its popup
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
        view.style.inlineSize = "30%";
        view.style.blockSize = "50%";
        view.setAttribute("window", window.id);
        view.addEventListener("domicile-focus-request", () => {
          view.focus();
        });
        drawn.add(window.id);
        root.append(view);
        say(`listed private=${window.isPrivate}`);
      }
    }
  });

  desktop.addEventListener("extensionpopuprequested", ({ popup }) => {
    say(`asked popup=${new URL(popup).pathname}`);
  });

  // The fixture's name, from its manifest.
  const FIXTURE = "Domicile private-windows guard";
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
