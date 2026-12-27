// The shell module guard-extension-events.sh loads: every browser window the
// desk lists, full size, focused as it is drawn, and gone from the page once
// the desk no longer lists it.
//
// Console lines, which the engine writes to its log:
//
//   GUARD shell-loaded         this module ran
//   GUARD installed            the fixture's row arrived, badged: its
//                              listeners are added
//   GUARD drawn window=…       a browser window was drawn and focused
//   GUARD gone window=…        the desk no longer lists it
//
// The engine's document calls `HostShell` once the module loads.

export const HostShell = (root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const drawn = new Map();

  const draw = (id) => {
    // An explicit size: a replaced element with `auto` size takes its
    // intrinsic 300x150. `window` is set before attaching, since the element
    // reads it once, on asking for a guest.
    const view = document.createElement("webview");
    view.style.position = "absolute";
    view.style.inset = "0";
    view.style.inlineSize = "100%";
    view.style.blockSize = "100%";
    view.style.border = "0";
    view.setAttribute("window", id);
    root.append(view);
    view.focus();
    drawn.set(id, view);
    say(`drawn window=${id}`);
  };

  desktop.addEventListener("browserwindowschanged", () => {
    const listed = new Set(
      (desktop.browserWindows ?? []).map((window) => window.id),
    );
    for (const [id, view] of drawn) {
      if (!listed.has(id)) {
        view.remove();
        drawn.delete(id);
        say(`gone window=${id}`);
      }
    }
    for (const id of listed) {
      if (!drawn.has(id)) {
        draw(id);
      }
    }
  });

  // The fixture's name, from its manifest.
  const FIXTURE = "Domicile extension-events guard";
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
