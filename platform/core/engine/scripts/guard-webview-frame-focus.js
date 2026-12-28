// Shell module for guard-webview-frame-focus.sh: a field in the shell above a
// browser window showing guard-webview-frame-focus-server.py's page.
//
// For each of the page's fields, a press gives it the keyboard, the shell takes
// the keyboard for its own field, as a launcher does, and gives it back to the
// page with `focus()`.
//
// Console lines (the engine writes them to its log):
//
//   GUARD shell-loaded     the module ran
//   GUARD press <name>     press on that field now
//   GUARD leaving <name>   the shell takes the keyboard
//   GUARD returning <name> the shell gives it back
//   GUARD returned <name>  the page has had time to say which field has it
//   GUARD done             every field had its turn
//
// ?returns=no is the control: the shell keeps the keyboard.

export const HostShell = () => {
  /** Reads a required query parameter. */
  const required = (parameters, name) => {
    const value = parameters.get(name);
    if (value === null) {
      throw new Error(`guard-webview-frame-focus: ?${name}= is required`);
    } else {
      return value;
    }
  };

  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const parameters = new URLSearchParams(location.search);
  const source = required(parameters, "src");
  const returns = required(parameters, "returns") === "yes";
  const stripHeight = `${required(parameters, "strip")}px`;
  // Long enough for a focus change to cross three processes and for the page's
  // timer to see it.
  const SETTLE_MS = 700;
  const PRESS_MS = 10_000;

  const field = document.createElement("input");
  field.style.position = "absolute";
  field.style.insetBlockStart = "0";
  field.style.insetInlineStart = "0";

  // A replaced element: sized explicitly, or it takes 300x150.
  const view = document.createElement("webview");
  view.style.position = "absolute";
  view.style.insetBlockStart = stripHeight;
  view.style.insetInlineStart = "0";
  view.style.inlineSize = "100%";
  view.style.blockSize = `calc(100% - ${stripHeight})`;
  view.style.border = "0";

  const sleep = (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });

  const loaded = () =>
    new Promise((resolve) => {
      const check = () => {
        if (view.url !== "" && !view.loading) {
          view.removeEventListener("domicile-loading-change", check);
          resolve();
        }
      };
      view.addEventListener("domicile-loading-change", check);
      check();
    });

  /** Resolves once a press gave the page the focus, or none came. */
  const pressed = () =>
    new Promise((resolve) => {
      const timeout = setTimeout(resolve, PRESS_MS);
      view.addEventListener(
        "domicile-guest-focus",
        () => {
          clearTimeout(timeout);
          resolve();
        },
        { once: true },
      );
    });

  const run = async () => {
    await loaded();
    // The first frames, so a press can be aimed.
    await sleep(2000);
    for (const name of ["page", "same", "cross"]) {
      field.focus();
      await sleep(SETTLE_MS);
      const press = pressed();
      say(`press ${name}`);
      await press;
      await sleep(SETTLE_MS);
      say(`leaving ${name}`);
      field.focus();
      await sleep(SETTLE_MS);
      say(`returning ${name}`);
      if (returns) {
        view.focus();
      }
      await sleep(SETTLE_MS);
      say(`returned ${name}`);
    }
    say("done");
  };

  document.body.style.margin = "0";
  document.body.style.blockSize = "100vh";
  // `src` last: it requests a guest, which needs the element in the document.
  document.body.append(field, view);
  view.setAttribute("src", source);
  say("shell-loaded");
  run().catch((error) => {
    say(`failed ${error}`);
  });
};
