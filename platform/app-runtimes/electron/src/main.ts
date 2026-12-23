#!/usr/bin/env node
// Runs an installed Electron app's main process on Domicile:
// `electron-host <install>/resources [app arguments…]`. Only the hand-offs of
// host power to the app happen here, which the security gate holds this file
// for; run-app.ts does everything else.

// First: before any module makes a schema.
import "./zod-without-eval.ts";

import {
  addMainProcessMembers,
  appNetwork,
  keepProcessRunning,
  runCommonJsMain,
  serveModules,
} from "./host-hand-offs.ts";
import { Priority, say } from "./journal.ts";
import { fail, prepareApp } from "./run-app.ts";

const main = async (argv: string[]) => {
  const { afterMain, beforeMain, electron, mirror, pkg } = await prepareApp(
    argv,
    appNetwork(),
  );
  serveModules(
    {
      electron,
      "electron/main": electron,
    },
    // Electron's fs without its asar reading, which Node's never has.
    { "original-fs": "node:fs" },
  );
  addMainProcessMembers(mirror);
  await beforeMain();
  keepProcessRunning((text) => {
    say(Priority.Error, `electron-host: ${text}`);
  });
  if (pkg.esm) {
    await import(pkg.main);
  } else {
    runCommonJsMain(pkg.main);
  }
  afterMain();
};

// Not awaited at the top level, which the sandbox's compartments can't run.
main(process.argv.slice(2)).catch((error: unknown) => {
  fail(error instanceof Error ? (error.stack ?? error.message) : String(error));
});
