// Shell module for guard-webview-focus-crossing.sh: a field in the shell beside
// a browser window, and a shell that is busy when a press lands on it.
//
// The press makes the browser focus the shell. The shell, busy, handles the
// press first, takes the focus and gives it back to the page, so the browser's
// message arrives after the shell's own. The field must still be able to take the
// keyboard after that.
//
// Then a press lands on the page, and the shell focuses the field from inside
// the event that says the page took the focus. The field must have it after.
// A shell that focuses the pressed page itself there must leave it focused.
//
// Then the shell opens a new browser window and focuses it, while its compositor
// thread is held still. The browser's word that the shell has the focus, which
// comes first and goes through that thread, arrives after the window's page
// was attached. The page must still have the keyboard.
//
// Console lines (the engine writes them to its log):
//
//   GUARD shell-loaded          the module ran
//   GUARD busy n                the shell stops answering for BUSY_MS: press now
//   GUARD round n crossed=… took=…
//                               `crossed`: the press landed while the shell was
//                               busy. `took`: the field took the keyboard after
//   GUARD aim n                 press on the page now
//   GUARD inside n kept=…       `kept`: the field has the keyboard after a press
//                               on the page it was focused inside of
//   GUARD aim-again n           press on the page now
//   GUARD again n stayed=…      `stayed`: the pressed page has the keyboard,
//                               though the shell focused it inside the event
//   GUARD hold n                hold the shell's compositor thread now
//   GUARD release n             let it go
//   GUARD opened n reached=…    `reached`: the new window's page has the keyboard
//   GUARD done                  every round ran
//
// ?asks=no is the control: the shell never focuses the field or a new window, so
// no round may report that it has the keyboard.

export const HostShell = () => {
  /** Reads a required query parameter. */
  const required = (parameters, name) => {
    const value = parameters.get(name);
    if (value === null) {
      throw new Error(`guard-webview-focus-crossing: ?${name}= is required`);
    } else {
      return value;
    }
  };

  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const parameters = new URLSearchParams(location.search);
  const source = required(parameters, "src");
  const rounds = Number(required(parameters, "rounds"));
  const asks = required(parameters, "asks") === "yes";
  // Long enough for the script to start, connect and press.
  const BUSY_MS = 2000;
  const PRESS_MS = 10_000;
  // Long enough for the thread to be held, or a page to be attached.
  const HOLD_MS = 1500;

  const field = document.createElement("input");
  field.style.position = "absolute";
  field.style.insetBlockStart = "0";
  field.style.insetInlineStart = "0";

  const page = (start, size) => {
    const element = document.createElement("webview");
    element.style.position = "absolute";
    element.style.insetBlock = "0";
    element.style.insetInlineStart = start;
    // A replaced element: sized explicitly, or it takes 300x150.
    element.style.inlineSize = size;
    element.style.blockSize = "100%";
    element.style.border = "0";
    return element;
  };
  const view = page("50%", "50%");
  // Has the focus before the presses that `again` reports.
  const other = page("30%", "20%");

  // `src` last: it requests a guest, which needs the element in the document.
  const show = (element) => {
    document.body.append(element);
    element.setAttribute("src", source);
  };

  const sleep = (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });

  const loaded = (element) =>
    new Promise((resolve) => {
      const check = () => {
        if (element.url !== "" && !element.loading) {
          element.removeEventListener("domicile-loading-change", check);
          resolve();
        }
      };
      element.addEventListener("domicile-loading-change", check);
      check();
    });

  /** When the press was made, once the shell has given the page the focus. */
  const press = () =>
    new Promise((resolve) => {
      const timeout = setTimeout(() => {
        resolve(Number.POSITIVE_INFINITY);
      }, PRESS_MS);
      addEventListener(
        "mousedown",
        (event) => {
          // Or the press focuses the shell's body, after the page.
          event.preventDefault();
          // Focusing the page alone would do nothing: the shell has not heard
          // yet that the page lost the focus.
          field.focus();
          view.focus();
          clearTimeout(timeout);
          resolve(event.timeStamp);
        },
        { once: true },
      );
    });

  /** Resolves once the page has said it took the focus, or never did. */
  const pageTookFocus = (inside) =>
    new Promise((resolve) => {
      const timeout = setTimeout(resolve, PRESS_MS);
      view.addEventListener(
        "domicile-guest-focus",
        () => {
          inside();
          clearTimeout(timeout);
          resolve();
        },
        { once: true },
      );
    });

  /** Whether the field has the keyboard. */
  const hasKeyboard = () =>
    document.activeElement === field && document.hasFocus();

  /** Whether the page of `element` has it: the shell's document then has not. */
  const pageHasKeyboard = (element) =>
    document.activeElement === element && !document.hasFocus();

  const run = async () => {
    await Promise.all([loaded(view), loaded(other)]);
    // The first frames, so the page can take focus and a press can be aimed.
    await sleep(1000);
    for (let round = 1; round <= rounds; round++) {
      field.blur();
      view.focus();
      await sleep(500);
      const pressed = press();
      say(`busy ${round}`);
      const until = performance.now() + BUSY_MS;
      while (performance.now() < until) {
        // Busy, as a shell drawing a heavy frame is.
      }
      const crossed = (await pressed) < until;
      await sleep(500);
      if (asks) {
        field.focus();
      }
      await sleep(500);
      say(`round ${round} crossed=${crossed} took=${hasKeyboard()}`);
    }
    for (let round = 1; round <= rounds; round++) {
      view.focus();
      field.focus();
      field.blur();
      await sleep(500);
      const taken = pageTookFocus(() => {
        if (asks) {
          field.focus();
        }
      });
      say(`aim ${round}`);
      await taken;
      await sleep(500);
      say(`inside ${round} kept=${hasKeyboard()}`);
    }
    for (let round = 1; round <= rounds; round++) {
      other.focus();
      await sleep(500);
      const taken = pageTookFocus(() => {
        view.focus();
      });
      say(`aim-again ${round}`);
      await taken;
      await sleep(500);
      say(`again ${round} stayed=${pageHasKeyboard(view)}`);
    }
    for (let round = 1; round <= rounds; round++) {
      view.focus();
      await sleep(500);
      say(`hold ${round}`);
      await sleep(HOLD_MS);
      const opened = page("0", "30%");
      show(opened);
      if (asks) {
        opened.focus();
      }
      await sleep(HOLD_MS);
      say(`release ${round}`);
      await sleep(HOLD_MS);
      say(`opened ${round} reached=${pageHasKeyboard(opened)}`);
      opened.remove();
    }
    say("done");
  };

  document.body.style.margin = "0";
  document.body.style.blockSize = "100vh";
  document.body.append(field);
  show(view);
  show(other);
  say("shell-loaded");
  run().catch((error) => {
    say(`failed ${error}`);
  });
};
