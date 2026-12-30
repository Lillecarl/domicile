// The shell module guard-extension-pages-close.sh loads: draws every browser
// window the desk lists, side by side, and says as each comes and goes.
//
// Console lines, which the engine writes to its log:
//
//   GUARD shell-loaded           this module ran
//   GUARD running                the default profile's copy of the fixture is
//                                in the tray
//   GUARD stopped                it left the tray
//   GUARD drawn window=…         a browser window was listed, and is drawn
//   GUARD ready window=…         the fixture's page in it titled itself `ready`
//   GUARD gone window=…          it left the list
//
// The engine's document calls `HostShell` once the module loads.

export const HostShell = (root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const draw = (id) => {
    // An explicit size: a replaced element with `auto` size takes its
    // intrinsic 300x150. `window` is set before attaching, since the element
    // reads it once, on asking for a guest.
    const view = document.createElement("webview");
    view.style.inlineSize = "30%";
    view.style.blockSize = "50%";
    view.setAttribute("window", id);
    root.append(view);
    say(`drawn window=${id}`);
    return view;
  };

  const drawn = new Map();
  const ready = new Set();
  desktop.addEventListener("browserwindowschanged", () => {
    const windows = desktop.browserWindows ?? [];
    for (const { id, title } of windows) {
      if (!drawn.has(id)) {
        drawn.set(id, draw(id));
      }
      if (title === "ready" && !ready.has(id)) {
        ready.add(id);
        say(`ready window=${id}`);
      }
    }
    for (const [id, view] of drawn) {
      if (!windows.some((window) => window.id === id)) {
        drawn.delete(id);
        view.remove();
        say(`gone window=${id}`);
      }
    }
  });

  // The fixture's name, from its manifest.
  const FIXTURE = "Domicile pages-close guard";
  let running = false;
  desktop.addEventListener("extensionschanged", () => {
    const listed = (desktop.extensions ?? []).some(
      ({ name }) => name === FIXTURE,
    );
    if (listed !== running) {
      running = listed;
      say(running ? "running" : "stopped");
    }
  });

  say("shell-loaded");
};
