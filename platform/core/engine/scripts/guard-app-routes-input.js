// The shell guard-app-routes-input.sh drives. It draws two windows, asks for the
// keyboard for `term`, back, and for `term` again, and calls nothing else that
// routes input -- there is no `registerElements` any more, and
// this page has no pointer listener of its own -- then reports:
//
//   GUARD ready                        both windows are on the desk, and the
//                                      compositor has answered all but the
//                                      last of the asks for the keyboard
//   GUARD focus-requested <id> <how>   a press asked for the keyboard, with
//                                      whether the event bubbles and can be
//                                      canceled
//   GUARD keydown <code>               a key reached this document
//   GUARD key-delivered <id> <how>     a key press reached a window's client,
//                                      with whether the event bubbles
//   GUARD made-up <type>               input this page made: an event it built,
//                                      or the user's own sent again
//   GUARD wheel-held <id>              a wheel came as part of a frame
//   GUARD wheel-between-frames <id>    a wheel came on its own
//   GUARD pressed <tag>                the control only: a press reached this
//                                      document, on what
//
// `term` is 200x100 of this page's pixels, turned and scaled on the way to the
// screen: `translate(400px, 0) rotate(90deg) scale(2)` about its top left, so
// its own point (x, y) is drawn at (500 - 2y, 50 + 2x). Its client drew 400x200,
// twice the element. `menu` is a popup over it, 50x40 at 700,500 and untouched.
//
// The second press on `menu` removes it, as a shell does with a window that
// closes under the pointer.
//
// `?kind=div` is the control: the same boxes, as `<div>`s.

const KIND =
  new URL(location.href).searchParams.get("kind") === "div" ? "div" : "app";

const place = (appId, style) => {
  const element =
    KIND === "div"
      ? document.createElement("div")
      : document.createElement("app");
  element.setAttribute("app-id", appId);
  Object.assign(element.style, { margin: "0", position: "fixed", ...style });
  document.body.append(element);
  return element;
};

// Every kind of pointer input an <app> passes on, made here rather than by the
// user, at a point in `term` the user never touches. A click is in it because Blink runs its default
// handling for one a script made, and for no other type.
const makeUpInput = (element) => {
  const at = {
    bubbles: true,
    button: 0,
    buttons: 1,
    cancelable: true,
    clientX: 480,
    clientY: 170,
    composed: true,
    isPrimary: true,
    pointerId: 1,
  };
  const mouse = { ...at, pointerType: "mouse" };
  const touch = { ...at, pointerId: 7, pointerType: "touch" };
  const events = [
    new PointerEvent("pointermove", mouse),
    new PointerEvent("pointerdown", mouse),
    new PointerEvent("pointerup", mouse),
    new PointerEvent("pointerout", mouse),
    new PointerEvent("pointerdown", touch),
    new PointerEvent("pointermove", touch),
    new PointerEvent("pointerup", touch),
    new WheelEvent("wheel", { ...at, deltaY: 100 }),
    new WheelEvent("click", { ...at, deltaY: 100 }),
    new PointerEvent("click", mouse),
    new DragEvent("dragover", at),
    new DragEvent("drop", at),
  ];
  for (const event of events) {
    element.dispatchEvent(event);
  }
  element.click();
};

export const HostShell = (_root, desktop) => {
  if (desktop === null || desktop === undefined) {
    throw new Error(
      "guard-app-routes-input: no desktop was handed to Shell, so this" +
        " document was not served by the forked engine",
    );
  }
  const term = place("term", {
    background: "#336",
    height: "100px",
    left: "100px",
    top: "50px",
    transform: "translate(400px, 0) rotate(90deg) scale(2)",
    transformOrigin: "0 0",
    width: "200px",
  });
  const menu = place("menu", {
    background: "#633",
    height: "40px",
    left: "700px",
    top: "500px",
    width: "50px",
  });

  let menuPressed = false;
  document.addEventListener("domicile-focus-requested", (event) => {
    console.log(
      `GUARD focus-requested ${event.detail.appId} bubbles=${event.bubbles} cancelable=${event.cancelable}`,
    );
    if (event.target === menu) {
      if (menuPressed) {
        menu.remove();
      }
      menuPressed = true;
    }
  });
  document.addEventListener("keydown", (event) => {
    console.log(`GUARD keydown ${event.code}`);
  });
  document.addEventListener("domicile-key-delivered", (event) => {
    console.log(
      `GUARD key-delivered ${event.target.getAttribute?.("app-id") ?? event.target.localName} bubbles=${event.bubbles}`,
    );
  });
  // What reached the page, for the failure message only: the verdict never
  // reads these. Capture-phase on the document, so they hear an event before
  // anything below it can stop it, and change nothing the <app> does with it.
  // On the document, not the window, so the gate reads `target` as an
  // element's rather than the window's.
  const saw = (event) => {
    console.log(
      `GUARD saw ${event.type} ${event.target.localName}#${event.target.getAttribute?.("app-id") ?? ""} at ${event.clientX},${event.clientY} trusted=${event.isTrusted}`,
    );
  };
  const early = { capture: true, passive: true };
  // Blink runs a wheel it held just before the frame's animation callbacks, in
  // the frame's own task, so one asked for here runs ahead of a posted message.
  const sayWhetherHeld = (event) => {
    if (!event.isTrusted) {
      return;
    }
    const appId = event.target.getAttribute?.("app-id") ?? "";
    const { port1, port2 } = new MessageChannel();
    const frame = requestAnimationFrame(() => {
      port1.close();
      console.log(`GUARD wheel-held ${appId}`);
    });
    port1.addEventListener("message", () => {
      cancelAnimationFrame(frame);
      port1.close();
      console.log(`GUARD wheel-between-frames ${appId}`);
    });
    port1.start();
    port2.postMessage(null);
  };
  const heardMadeUp = (event) => {
    if (!event.isTrusted) {
      console.log(`GUARD made-up ${event.type}`);
    }
  };
  for (const type of [
    "pointermove",
    "pointerdown",
    "pointerup",
    "pointerout",
    "wheel",
    "click",
    "dragover",
    "drop",
  ]) {
    term.addEventListener(type, heardMadeUp, { passive: true });
  }
  document.addEventListener("keydown", heardMadeUp);
  document.addEventListener("keyup", heardMadeUp);
  document.addEventListener("pointerdown", saw, early);
  document.addEventListener("pointerup", saw, early);
  document.addEventListener("mousedown", saw, early);
  document.addEventListener("wheel", saw, early);
  document.addEventListener("wheel", sayWhetherHeld, early);
  if (KIND === "div") {
    document.addEventListener("pointerdown", (event) => {
      console.log(`GUARD pressed ${event.target.localName}`);
    });
  }

  // The compositor says where the keyboard is after it lists the windows, and
  // again for each ask it answers.
  let answers = 0;
  desktop.addEventListener("focusedwindowchanged", () => {
    answers += 1;
    if (answers === 1 && KIND === "app") {
      desktop.focusApp("term");
      desktop.focusChrome();
      desktop.focusApp("term");
    }
    if (answers === (KIND === "app" ? 3 : 1)) {
      const ids = desktop.windows.map((window) => window.appId);
      if (!ids.includes("term") || !ids.includes("menu")) {
        throw new Error(
          `guard-app-routes-input: the desk lists only ${ids.join(", ")}`,
        );
      }
      makeUpInput(term);
      // The user's own press and key, each sent again once it is over.
      term.addEventListener(
        "pointerdown",
        (event) => {
          setTimeout(() => {
            term.dispatchEvent(event);
            // `term` has the keyboard now.
            for (const type of ["keydown", "keyup"]) {
              document.body.dispatchEvent(
                new KeyboardEvent(type, {
                  bubbles: true,
                  cancelable: true,
                  code: "KeyB",
                  key: "b",
                }),
              );
            }
          }, 0);
        },
        { once: true },
      );
      document.addEventListener(
        "keydown",
        (event) => {
          setTimeout(() => document.body.dispatchEvent(event), 0);
        },
        { once: true },
      );
      console.log("GUARD ready");
    }
  });
};
