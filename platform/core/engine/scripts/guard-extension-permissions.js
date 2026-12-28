// Shell for guard-extension-permissions.sh: draws every browser window the
// engine lists, clicks the fixture's button for each of its requests, and
// answers the prompt as that request's name says.
//
// Loaded on a domicile:// page, the only origin WebViewGuestHost is bound for.
// Domicile calls `HostShell` once the module loads.
//
// Prints `GUARD prompt <name> kind=… subject=… details=…` for each prompt.

export const HostShell = (root, desktop) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  // The name the button's title shows once a request was answered, and the
  // request the next click makes.
  const NEXT = {
    accepted: "again",
    again: "locked",
    dismissed: "unclaimed",
    locked: "locked-meanwhile",
    "locked-meanwhile": "gone",
    "no-gesture": "no-tab",
    "no-tab": "dismissed",
    quiet: "twice",
    twice: "accepted",
    unclaimed: "quiet",
  };

  const view = document.createElement("webview");
  // An explicit size: `auto` is the intrinsic 300x150.
  view.style.inlineSize = "320px";
  view.style.blockSize = "200px";

  let current = "no-gesture";

  const onceLocked = (locked, then) => {
    const changed = () => {
      if (desktop.locked === locked) {
        desktop.removeEventListener("lockedchanged", changed);
        then();
      }
    };
    desktop.addEventListener("lockedchanged", changed);
    if (locked) {
      desktop.lock();
    } else {
      desktop.unlock("any");
    }
  };

  const click = () => {
    desktop.activateExtension(desktop.extensions[0].id);
  };

  const next = () => {
    current = NEXT[current];
    say(`asks ${current}`);
    if (current === "locked") {
      onceLocked(true, click);
    } else if (current === "locked-meanwhile" || current === "gone") {
      onceLocked(false, click);
    } else {
      click();
    }
  };

  // The page is up, which the request after `no-tab` waits for.
  let paged = false;
  const advance = () => {
    const [row] = desktop.extensions ?? [];
    if (
      row?.title === current &&
      current !== "gone" &&
      (paged || current !== "no-tab")
    ) {
      next();
    }
  };

  view.addEventListener("domicile-page-change", () => {
    if (!paged && view.url.startsWith("http")) {
      paged = true;
      view.focus();
      advance();
    }
  });

  view.addEventListener("domicile-prompt", (event) => {
    say(
      `prompt ${current} kind=${event.kind} subject=${event.subject}` +
        ` details=${event.details.join("|")}`,
    );
    if (current === "unclaimed") {
      return;
    }
    event.preventDefault();
    if (current === "accepted") {
      event.accept();
    } else if (current === "locked-meanwhile") {
      onceLocked(true, () => {
        event.accept();
      });
    } else if (current === "gone") {
      view.remove();
    } else {
      // Later, so that `twice` has asked twice by then.
      setTimeout(() => {
        event.dismiss();
      }, 500);
    }
  });

  desktop.addEventListener("browserwindowschanged", () => {
    const [first] = desktop.browserWindows ?? [];
    if (first !== undefined && !view.hasAttribute("window")) {
      // Before the view enters the document, which reads it once.
      view.setAttribute("window", first.id);
      root.append(view);
    }
  });
  desktop.addEventListener("extensionschanged", advance);
  say("listening");
};
