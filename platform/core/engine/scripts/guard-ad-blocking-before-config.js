// The shell for guard-ad-blocking-before-config.sh. It draws one <webview> on
// guard-ad-blocking-server.py's page as soon as it runs, before the
// compositor's `browser_profiles`, which name the block list, have arrived.
//
// - `?page=` is the page's address, without its query.
//
// It logs `GUARD shell-loaded` to the console, which the engine writes to its
// log; the page logs which of its scripts ran itself, as `as=early`.
//
// Everything is inside `HostShell`, which Domicile's document calls once the
// module loads.

export const HostShell = () => {
  const page = new URLSearchParams(location.search).get("page");
  if (page === null) {
    throw new Error("guard-ad-blocking-before-config: ?page= is required");
  }

  document.body.style.margin = "0";
  document.body.style.display = "flex";
  document.body.style.blockSize = "100vh";

  const view = document.createElement("webview");
  view.style.flex = "1";
  view.style.border = "0";
  view.setAttribute("src", `${page}?as=early`);
  document.body.append(view);

  console.log("GUARD shell-loaded");
};
