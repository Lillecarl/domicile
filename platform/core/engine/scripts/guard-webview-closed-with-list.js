// The shell for guard-webview-closed-with-list.sh. It draws a page with a list
// in a <webview> that is no window, as an extension's popup is, and another
// page of the same site that keeps their renderer running. It takes the first
// one away as its page asks to close.
//
// It logs `GUARD loaded` once both pages loaded, `GUARD closed` as it takes the
// page away, and `GUARD outlived` a while after.

// Far longer than the renderer takes to close the page's list.
const OUTLIVED_MS = 3000;

export const HostShell = () => {
  const src = new URLSearchParams(location.search).get("src");

  const draw = (path, inset) => {
    const view = document.createElement("webview");
    view.style.cssText = `position:absolute;inset:${inset};width:100%;height:50%`;
    document.body.append(view);
    view.src = `${src}${path}`;
    return view;
  };

  const page = draw("/page", "0 auto auto 0");
  const other = draw("/other", "50% auto auto 0");

  let loaded = false;
  const check = () => {
    if (
      !loaded &&
      [page, other].every((view) => view.url !== "" && !view.loading)
    ) {
      loaded = true;
      console.log("GUARD loaded");
    }
  };
  for (const view of [page, other]) {
    view.addEventListener("domicile-loading-change", check);
  }

  page.addEventListener("domicile-close", () => {
    page.remove();
    console.log("GUARD closed");
    setTimeout(() => {
      console.log("GUARD outlived");
    }, OUTLIVED_MS);
  });
};
