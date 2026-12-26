// The shell guard-app-box-keeps-its-size.sh drives: `<app>`s a fraction of a
// pixel apart, two heights at each place. Each is a pixel wider than the one
// before, so the guard can tell their layers apart.
//
//   GUARD laid-out <widths of the 20.5px ones> <widths of the 20.25px ones>

const PLACES = [10, 60.25, 110.5, 160.75];

export const HostShell = () => {
  let width = 100;
  const place = (top, left, height) => {
    width += 1;
    const element = document.createElement("app");
    element.setAttribute("app-id", `window-${width}`);
    Object.assign(element.style, {
      height: `${height}px`,
      left: `${left}px`,
      margin: "0",
      position: "fixed",
      top: `${top}px`,
      width: `${width}px`,
    });
    document.body.append(element);
    return width;
  };
  const taller = PLACES.map((top) => place(top, 10, 20.5));
  const shorter = PLACES.map((top) => place(top, 300, 20.25));
  // DevTools sends the layers when the page gains or loses one.
  const extra = document.createElement("div");
  Object.assign(extra.style, {
    background: "#336",
    height: "10px",
    willChange: "transform",
  });
  setInterval(() => {
    if (extra.isConnected) {
      extra.remove();
    } else {
      document.body.append(extra);
    }
  }, 250);
  console.log(`GUARD laid-out ${taller.join(",")} ${shorter.join(",")}`);
};
