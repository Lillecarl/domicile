// Prints `electron-on-linux.json` with each answer asked of Electron again:
// whether its Linux build has each member its typings mark as macOS's or
// Windows'. Run it after moving `ELECTRON_VERSION`, with that Electron, and
// format what it prints. For a member `electron-surface.ts` says has no answer,
// add its name to the JSON first, with either answer:
//
//   electron --headless scripts/electron-on-linux.mjs > /tmp/on-linux.json
//   mv /tmp/on-linux.json scripts/electron-on-linux.json

import { stderr, stdout } from "node:process";
import {
  app,
  BaseWindow,
  BrowserWindow,
  clipboard,
  dialog,
  inAppPurchase,
  Menu,
  MenuItem,
  Notification,
  nativeImage,
  nativeTheme,
  powerMonitor,
  pushNotifications,
  screen,
  shell,
  systemPreferences,
  Tray,
} from "electron";
import recorded from "./electron-on-linux.json" with { type: "json" };

/** `names`, each with whether `value` has it. */
const ask = (names, value) =>
  Object.fromEntries(Object.keys(names).map((name) => [name, name in value]));

/** The answers for each of `names`' owners, among `values`. */
const askEach = (names, values) => {
  const owners = new Map(Object.entries(values));
  return Object.fromEntries(
    Object.entries(names).map(([owner, theirs]) => {
      const value = owners.get(owner);
      if (value === undefined) {
        throw new Error(`nothing here to ask for ${owner}'s members`);
      }
      return [owner, ask(theirs, value)];
    }),
  );
};

app
  .whenReady()
  .then(() => {
    const window = new BrowserWindow({ show: false });
    const image = nativeImage.createEmpty();
    const answers = {
      instances: askEach(recorded.instances, {
        BaseWindow: new BaseWindow({ show: false }),
        BrowserWindow: window,
        MenuItem: new MenuItem({ label: "x" }),
        NativeImage: image,
        Notification: new Notification(),
        Tray: new Tray(image),
        WebContents: window.webContents,
      }),
      modules: askEach(recorded.modules, {
        app,
        clipboard,
        dialog,
        inAppPurchase,
        Menu,
        Notification,
        nativeImage,
        nativeTheme,
        powerMonitor,
        pushNotifications,
        screen,
        shell,
        systemPreferences,
      }),
    };
    stdout.write(`${JSON.stringify(answers, undefined, 2)}\n`, () => {
      app.exit(0);
    });
  })
  .catch((error) => {
    stderr.write(`${String(error)}\n`);
    app.exit(1);
  });
