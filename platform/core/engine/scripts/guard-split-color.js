// The shell guard-headless-desk.sh drives: `?left=` for the page's first
// `?split=` pixels and `?right=` past them, so a capture of each display shows
// which part of the desk it holds.
//
// With `?clicked=` and `?typed=`, a press past the split turns that side
// `clicked`, and the A key turns the first side `typed`, so a capture shows
// that the desk's input reached the page. The press counts only where the
// engine says the pointer is (`pointerPosition`), which is where a screen cast
// draws it. The key is matched by its code: the guard runs with no compositor,
// so no keymap.
//
// With `?slept=` and `?woke=` too, the page turns the first side `slept` when
// it is shown after being hidden, and the B key turns it `woke`, so a capture
// shows that a page woken after a blank still takes keys.
//
// Everything is inside `HostShell`, which the document Domicile writes calls once
// the module has loaded.

export const HostShell = (_root, desktop) => {
  const query = new URLSearchParams(location.search);
  let left = query.get("left");
  let right = query.get("right");
  const split = query.get("split");
  const clicked = query.get("clicked");
  const typed = query.get("typed");
  const slept = query.get("slept");
  const woke = query.get("woke");
  if (left === null || right === null || split === null) {
    throw new Error(
      "guard-split-color: ?left=, ?right= and ?split= are required",
    );
  } else {
    const paint = () => {
      document.body.style.background = `linear-gradient(to right, #${left} ${split}px, #${right} ${split}px)`;
    };
    document.body.style.margin = "0";
    document.body.style.height = "100vh";
    paint();
    if (clicked !== null) {
      addEventListener("pointerdown", (event) => {
        if (event.clientX >= Number(split)) {
          desktop.pointerPosition().then((at) => {
            if (at?.x === event.clientX && at.y === event.clientY) {
              right = clicked;
              paint();
            } else {
              console.error(
                `guard-split-color: pressed at ${event.clientX},${event.clientY}, but the engine has the pointer at ${at?.x},${at?.y}`,
              );
            }
          }, console.error);
        }
      });
    }
    if (typed !== null) {
      addEventListener("keydown", (event) => {
        if (event.code === "KeyA") {
          left = typed;
          paint();
        }
      });
    }
    if (slept !== null && woke !== null) {
      let hidden = false;
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") {
          hidden = true;
        } else if (hidden) {
          left = slept;
          paint();
        }
      });
      addEventListener("keydown", (event) => {
        if (event.code === "KeyB") {
          left = woke;
          paint();
        }
      });
    }
  }
};
