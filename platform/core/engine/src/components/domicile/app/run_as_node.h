// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_APP_RUN_AS_NODE_H_
#define COMPONENTS_DOMICILE_APP_RUN_AS_NODE_H_

namespace domicile {

// Whether the engine's program runs as Node.js rather than as a browser: with
// ELECTRON_RUN_AS_NODE set, and not empty, as Electron's does. An Electron
// app's main process runs this way (platform/app-runtimes/electron), and so
// does each process it starts with `process.execPath` and that variable, as
// on Electron. See "Running an app" in docs/architecture/ELECTRON-APPS.md.
bool RunsAsNode();

// Runs Node.js, Electron's Node the renderer has (//third_party/electron_node),
// with the program's arguments, and returns its exit code. Before
// anything of Chromium's starts: `main` calls it in place of ChromeMain. It
// takes ELECTRON_RUN_AS_NODE out of the environment Node gets.
int NodeMain(int argc, char** argv);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_APP_RUN_AS_NODE_H_
