// The shell module guard-click-activates-tab.sh loads: every browser
// window the desk lists, side by side, the first on the left. Once two are
// drawn and their pages have had time to load, it focuses the first, then
// keeps its own main thread busy for `?spin=` milliseconds, so anything that
// waits on this document waits that long. The guard checks that both pages
// had loaded before the spell.
//
// Console lines, which the engine writes to its log:
//
//   GUARD shell-loaded           this module ran
//   GUARD installed              the fixture's row arrived, badged: it is
//                                installed and its listener is registered
//   GUARD window id=… side=…     a browser window was drawn, on that side
//   GUARD first-focused          the first window's element took focus
//   GUARD spinning               the busy spell starts now
//   GUARD spun at=…              it ended, at Date.now()
//   GUARD reached id=… at=…      a window's page took the focus
//                                (`domicile-guest-focus`), as this document
//                                heard it, at Date.now()
//
// The engine's document calls `HostShell` once the module loads.

export const HostShell = (root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const spin = Number(new URLSearchParams(location.search).get("spin"));
  if (!(spin > 0)) {
    throw new Error("guard-click-activates-tab: ?spin= is required");
  }

  // Time for both pages to load, then for the first window's focus to cross
  // to the browser and back, before the spell starts.
  const LOAD_MS = 5000;
  const SETTLE_MS = 2000;

  const views = [];

  const startOnceDrawn = () => {
    views[0].focus();
    say("first-focused");
    setTimeout(() => {
      say("spinning");
      // After the line has gone, so the guard hears it before the spell.
      setTimeout(() => {
        const until = Date.now() + spin;
        while (Date.now() < until) {
          // Busy, on purpose: the guard measures what does not wait on this.
        }
        say(`spun at=${Date.now()}`);
      }, 0);
    }, SETTLE_MS);
  };

  document.addEventListener("domicile-guest-focus", (event) => {
    const id = event.target.getAttribute("window");
    say(`reached id=${id} at=${Date.now()}`);
  });

  desktop.addEventListener("browserwindowschanged", () => {
    for (const window of desktop.browserWindows ?? []) {
      const drawn = views.some(
        (view) => view.getAttribute("window") === window.id,
      );
      if (views.length < 2 && !drawn) {
        const side = views.length === 0 ? "left" : "right";
        // An explicit size: a replaced element with `auto` size takes its
        // intrinsic 300x150. `window` is set before attaching, since the
        // element reads it once, on asking for a guest.
        const view = document.createElement("webview");
        view.style.position = "absolute";
        view.style.insetBlockStart = "0";
        view.style.insetInlineStart = side === "left" ? "0" : "50%";
        view.style.inlineSize = "50%";
        view.style.blockSize = "100%";
        view.style.border = "0";
        view.setAttribute("window", window.id);
        views.push(view);
        root.append(view);
        say(`window id=${window.id} side=${side}`);
        if (views.length === 2) {
          setTimeout(startOnceDrawn, LOAD_MS);
        }
      }
    }
  });

  // The fixture's name, from its manifest.
  const FIXTURE = "Domicile click-activates-tab guard";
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
