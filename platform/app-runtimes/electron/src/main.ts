#!/usr/bin/env bun
// Runs an installed Electron app's main process on Domicile:
// `electron-host <install>/resources [app arguments…]`. Only the hand-offs of
// host power to the app happen here, which the security gate holds this file
// for; run-app.ts does everything else.

// First: before any module makes a schema.
import "./zod-without-eval";

import {
  addMainProcessMembers,
  giveNodeModuleHooks,
  giveOriginalFs,
  keepProcessRunning,
} from "./host-hand-offs";
import { Priority, say } from "./journal";
import { fail, prepareApp, warn } from "./run-app";

const main = async (argv: string[]) => {
  const { afterMain, beforeMain, mirror, moduleHooks, pkg } =
    await prepareApp(argv);
  giveOriginalFs();
  giveNodeModuleHooks(moduleHooks, warn);
  addMainProcessMembers(mirror);
  await beforeMain();
  keepProcessRunning((text) => {
    say(Priority.Error, `electron-host: ${text}`);
  });
  await import(pkg.main);
  afterMain();
};

// Not awaited at the top level, which the sandbox's compartments can't run.
main(process.argv.slice(2)).catch((error: unknown) => {
  fail(error instanceof Error ? (error.stack ?? error.message) : String(error));
});
