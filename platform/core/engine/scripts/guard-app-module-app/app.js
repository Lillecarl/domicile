// The app module guard-app-module.sh runs with `run_app`. Domicile calls
// `main` with the document's body and the `AppDomicile` the SDK's layer
// builds over a DomicileAppHost.
//
//   GUARD app-main narrow=<bool>   main ran; narrow when the desktop has no
//                                  `windows`, so it is not the shell's
//   GUARD app-answered written=<bool>  the stand-in compositor's answer to
//                                  the call reached the app, through the
//                                  layer
//   GUARD app-fetch own=… shell=…  whether fetch() read the app's own
//                                  file and the shell's: read, empty or
//                                  refused
//   GUARD app-isolated isolated=<bool> shared=<bool>  crossOriginIsolated,
//                                  and whether SharedArrayBuffer exists
//   GUARD app-elements element=<app|unknown> interface=<defined|undefined>
//                      embed=<defined|undefined> webview=<webview|unknown>
//                      webview-interface=<defined|undefined>
//                                  whether <app>, its interface,
//                                  canvas.embedExternalSurface(), <webview>
//                                  and its interface exist here: <webview>'s
//                                  must, and none of <app>'s
//
// Then it shows the page the window's fragment names, the guard's page
// server's, in a <webview>, and asks for a browser window, an extension's popup
// and a browser profile in three more, which the browser must refuse an app:
// the engine logs each refusal. That page logs its own line; see
// guard-app-only-in-shell-server.py.

export const main = (root, domicile) => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };
  root.textContent = "app module";
  const view = document.createElement("webview");
  say(
    "app-elements" +
      ` element=${document.createElement("app") instanceof HTMLUnknownElement ? "unknown" : "app"}` +
      ` interface=${"HTMLAppElement" in window ? "defined" : "undefined"}` +
      ` embed=${typeof document.createElement("canvas").embedExternalSurface === "function" ? "defined" : "undefined"}` +
      ` webview=${view instanceof HTMLUnknownElement ? "unknown" : "webview"}` +
      ` webview-interface=${"HTMLWebViewElement" in window ? "defined" : "undefined"}`,
  );
  const page = location.hash.slice(1);
  if (page === "") {
    throw new Error("guard-app-module: no page in the window's fragment");
  } else {
    view.style.inlineSize = "100%";
    view.style.blockSize = "100%";
    // Set `src` after attaching: it requests the guest, which needs a frame.
    root.append(view);
    view.setAttribute("src", page);
  }
  // A <webview> asks for its guest as it is attached.
  const browserWindow = document.createElement("webview");
  browserWindow.setAttribute("window", "guard-app-module-window");
  const popup = document.createElement("webview");
  popup.setAttribute("extensionpopup", "");
  const profile = document.createElement("webview");
  profile.setAttribute("profile", "guard-app-module-profile");
  root.append(browserWindow, popup, profile);
  say(
    `app-isolated isolated=${crossOriginIsolated} shared=${typeof SharedArrayBuffer === "function"}`,
  );
  say(
    `app-main narrow=${domicile.windows === undefined && typeof domicile.files?.write === "function"}`,
  );
  // The stand-in compositor answers every call `written`.
  domicile.files
    .write("/guard-app-module", "")
    .then((written) => {
      say(`app-answered written=${written.isOk()}`);
    })
    .catch((error) => {
      console.error("guard-app-module: the app's call failed", error);
    });
  Promise.all([
    reading("app.js", "export const main"),
    reading("domicile://shell/guard-app-module.js", "export const HostShell"),
  ])
    .then(([own, shell]) => {
      say(`app-fetch own=${own} shell=${shell}`);
    })
    .catch((error) => {
      console.error("guard-app-module: the app could not report", error);
    });
};

/** Whether fetch() answered `url` with `marker`, without it, or failed. */
const reading = (url, marker) =>
  fetch(url)
    .then((response) => response.text())
    .then(
      (text) => (text.includes(marker) ? "read" : "empty"),
      () => "refused",
    );
