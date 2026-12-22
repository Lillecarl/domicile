// The shell for guard-iframe-renderer-lingers.sh: one page, `?src=`, in a
// full-size <webview>. The page does the rest; see
// guard-iframe-renderer-lingers.py. It logs `GUARD shell-loaded` to the
// console, which the engine writes to its log.

export const HostShell = (root) => {
  const src = new URLSearchParams(location.search).get("src");
  if (src === null) {
    throw new Error("guard-iframe-renderer-lingers.js needs ?src=");
  }

  const view = document.createElement("webview");
  view.src = src;
  Object.assign(view.style, {
    blockSize: "100%",
    inlineSize: "100%",
    inset: "0",
    position: "fixed",
  });
  root.append(view);
  console.log("GUARD shell-loaded");
};
