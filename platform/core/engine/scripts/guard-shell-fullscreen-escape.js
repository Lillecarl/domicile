// Shell module for guard-shell-fullscreen-escape.sh: one button over the whole
// page, which asks for fullscreen as a video's fullscreen button does. It
// handles no keys, so the engine is the only thing that can end fullscreen.
//
// Console output, read by the guard from the engine log:
//
//   GUARD loaded               this module ran
//   GUARD fullscreen=yes|no    each `fullscreenchange`, with whether the
//                              document has a fullscreen element
//   GUARD refused …            the request was refused
//   GUARD keydown code=…       a key reached this document

export const HostShell = (root) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "fullscreen";
  button.style.position = "fixed";
  button.style.inset = "0";
  button.style.border = "0";
  button.addEventListener("click", () => {
    document.documentElement.requestFullscreen().catch((error) => {
      say(`refused ${error}`);
    });
  });

  document.addEventListener("fullscreenchange", () => {
    say(`fullscreen=${document.fullscreenElement === null ? "no" : "yes"}`);
  });
  document.addEventListener("keydown", (event) => {
    say(`keydown code=${event.code}`);
  });

  root.append(button);
  say("loaded");
};
