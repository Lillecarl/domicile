// The shell module guard-webview-press-keeps-focus.sh loads: a button in a
// strip at the top, and a `<webview>` of `?src=` under it.
//
// Once the page has loaded, the module focuses the `<webview>`, so its guest
// has the focus. The script then presses the button. The button cancels its
// `mousedown`, as a shell's Reload button does to leave the focus where it is.
// The control (`?control=1`) draws a text field in the button's place.
//
// Console lines, which the engine writes to its log:
//
//   GUARD shell-loaded          this module ran
//   GUARD ready has-focus=…     the `<webview>` was focused; whether the
//                               shell's document has the focus
//   GUARD after has-focus=… active=…
//                               a second after the press on the button:
//                               whether the shell's document has the focus,
//                               and its activeElement
//
// The engine's document calls `HostShell` once the module loads.

export const HostShell = () => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };
  const parameters = new URLSearchParams(location.search);
  const control = parameters.get("control") === "1";
  const source = parameters.get("src");
  if (source === null) {
    throw new Error("guard-webview-press-keeps-focus: ?src= is required");
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 1000));

  const button = document.createElement(control ? "input" : "button");
  if (!control) {
    button.textContent = "keeps the focus";
  }
  button.style.position = "absolute";
  button.style.insetBlockStart = "0";
  button.style.insetInlineStart = "0";
  button.style.inlineSize = "100px";
  button.style.blockSize = "40px";
  if (!control) {
    button.addEventListener("mousedown", (event) => event.preventDefault());
  }
  button.addEventListener("click", () => {
    settle().then(() => {
      say(`after has-focus=${document.hasFocus()} active=${document.activeElement?.localName}`);
    });
  });

  // An explicit size: a replaced element with `auto` size takes its intrinsic
  // 300x150.
  const view = document.createElement("webview");
  view.style.position = "absolute";
  view.style.insetBlockStart = "40px";
  view.style.insetInline = "0";
  view.style.inlineSize = "100%";
  view.style.blockSize = "calc(100% - 40px)";
  view.style.border = "0";

  let started = false;
  view.addEventListener("domicile-loading-change", () => {
    if (!started && !view.loading && view.url !== "") {
      started = true;
      view.focus();
      settle().then(() => say(`ready has-focus=${document.hasFocus()}`));
    }
  });

  document.body.style.margin = "0";
  document.body.append(button, view);
  view.setAttribute("src", source);
  say("shell-loaded");
};
