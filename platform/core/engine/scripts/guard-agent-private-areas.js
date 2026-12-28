// The shell guard-agent-private-areas.sh drives: a private <webview>, a
// normal one, and marks of what shows a private page: one in an open shadow
// root, one with a ringed dot hung off its corner, as a tab's icon has, one
// whose text its parent cuts short, one holding an input its component library
// hides at the page's corner, and two not drawn, under `opacity: 0` and
// `visibility: hidden`. `private_areas` must answer the private page and what
// each drawn mark draws, and never the normal page or an undrawn mark. The
// shell logs once each page has drawn.

/** A <webview> at a fixed place, with `private` set before it attaches. */
const view = (left, isPrivate) => {
  const made = document.createElement("webview");
  if (isPrivate) {
    made.setAttribute("private", "");
  }
  made.style.position = "absolute";
  made.style.left = `${left}px`;
  made.style.top = "50px";
  made.style.inlineSize = "320px";
  made.style.blockSize = "200px";
  return made;
};

/** A box at a fixed place, marked as showing a private page. */
const mark = (left, top, width, height) => {
  const made = document.createElement("div");
  made.setAttribute("data-domicile-private", "");
  made.style.position = "absolute";
  made.style.left = `${left}px`;
  made.style.top = `${top}px`;
  made.style.inlineSize = `${width}px`;
  made.style.blockSize = `${height}px`;
  return made;
};

export const HostShell = (root) => {
  document.body.style.margin = "0";
  const pages = [view(100, true), view(500, false)];
  // With a hidden input at the page's corner, as base-ui's: 200x40.
  const form = mark(100, 300, 200, 40);
  const input = document.createElement("input");
  Object.assign(input.style, {
    blockSize: "1px",
    border: "0",
    clipPath: "inset(50%)",
    inlineSize: "1px",
    left: "0",
    padding: "0",
    position: "fixed",
    top: "0",
  });
  form.append(input);
  root.append(...pages, form);
  const host = document.createElement("div");
  host.attachShadow({ mode: "open" }).append(mark(300, 400, 50, 20));
  root.append(host);
  // A 40x20 mark with an 8x8 dot at 636,316, past its corner, ringed 2px:
  // 46x26.
  const ringed = mark(600, 300, 40, 20);
  const dot = document.createElement("div");
  Object.assign(dot.style, {
    blockSize: "8px",
    boxShadow: "0 0 0 2px rgb(10, 20, 30)",
    inlineSize: "8px",
    left: "36px",
    position: "absolute",
    top: "16px",
  });
  ringed.append(dot);
  // Text far wider than the 50x20 box that cuts it, marked: 50x20.
  const cutShort = mark(700, 300, 50, 20);
  cutShort.removeAttribute("data-domicile-private");
  cutShort.style.overflow = "hidden";
  cutShort.style.whiteSpace = "nowrap";
  const title = document.createElement("span");
  title.setAttribute("data-domicile-private", "");
  title.style.display = "block";
  title.style.blockSize = "20px";
  title.style.inlineSize = "max-content";
  title.textContent = "A private title far too long for its box";
  cutShort.append(title);
  // Mounted but not drawn, as a tooltip is before it is placed: neither.
  const unseen = mark(0, 0, 70, 20);
  unseen.style.opacity = "0";
  const hidden = mark(800, 400, 30, 30);
  hidden.style.visibility = "hidden";
  root.append(ringed, cutShort, unseen, hidden);
  // Each page marks its URL once it has drawn, and the shell says so: a page
  // only runs frames while the engine shows it at a size, so by then
  // `private_areas` must count it. A private page's console is not logged.
  const script =
    'requestAnimationFrame(() => requestAnimationFrame(() => { history.replaceState(null, "", "#drawn"); }));';
  for (const [page, which] of [
    [pages[0], "private"],
    [pages[1], "normal"],
  ]) {
    const said = () => {
      if (page.url.endsWith("#drawn")) {
        page.removeEventListener("domicile-page-change", said);
        console.log(`GUARD private-areas ${which} page drawn`);
      }
    };
    page.addEventListener("domicile-page-change", said);
    page.setAttribute(
      "src",
      `data:text/html,${encodeURIComponent(`<p>GUARD page</p><script>${script}</script>`)}`,
    );
  }
};
