// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/app/run_as_node.h"

#include <stdlib.h>

#include <cstdlib>

#include "base/at_exit.h"
#include "base/base_paths.h"
#include "base/check.h"
#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/i18n/icu_util.h"
#include "base/path_service.h"
#include "node.h"
#include "third_party/icu/source/common/unicode/uloc.h"
#include "v8/include/v8-initialization.h"

namespace domicile {

namespace {

// V8's startup snapshot, beside the program: Chromium's V8 reads it from a
// file rather than from the binary. The engine ships one of the two, as its
// build arguments decide (.github/scripts/engine-release-package.sh); the
// context snapshot starts V8 as well, as gin loads it for every process.
base::FilePath StartupSnapshot(const base::FilePath& directory) {
  for (const char* name : {"snapshot_blob.bin", "v8_context_snapshot.bin"}) {
    const base::FilePath path = directory.Append(name);
    if (base::PathExists(path)) {
      return path;
    }
  }
  return base::FilePath();
}

}  // namespace

bool RunsAsNode() {
  const char* const value = std::getenv("ELECTRON_RUN_AS_NODE");
  return value != nullptr && *value != '\0';
}

int NodeMain(int argc, char** argv) {
  // As Electron's main does before its own NodeMain: Chromium's ICU, which
  // Node is built against and reads its data from icudtl.dat beside the
  // program, and //base's paths, which find it.
  base::CommandLine::Init(argc, argv);
  base::AtExitManager at_exit;
  CHECK(base::i18n::InitializeICU())
      << "domicile: Node.js has no ICU data beside the engine";
  // //base sets ICU's default locale to en-US; Node, as an Electron app's
  // main process, takes it from the environment (LC_ALL, LC_MESSAGES, LANG).
  UErrorCode locale_status = U_ZERO_ERROR;
  uloc_setDefault(nullptr, &locale_status);
  CHECK(U_SUCCESS(locale_status))
      << "domicile: Node.js cannot take ICU's locale from the environment";

  base::FilePath directory;
  CHECK(base::PathService::Get(base::DIR_EXE, &directory));
  const base::FilePath snapshot = StartupSnapshot(directory);
  CHECK(!snapshot.empty()) << "domicile: no V8 startup snapshot in "
                           << directory.value();
  v8::V8::InitializeExternalStartupDataFromFile(snapshot.value().c_str());

  // Electron's main and utility processes run without the variable, and apps
  // read it to tell their Node children apart (VS Code's command line runs as
  // one), so Node's process.env has it no more. Who starts this program again
  // as Node names it again, as Electron apps do and as the Electron host does
  // for its own children (platform/app-runtimes/electron/src/host-node-args.ts).
  unsetenv("ELECTRON_RUN_AS_NODE");

  // Node's own start, as its `node` program runs it
  // (node/patches/node/domicile_the_node_program_loads_v8_s_startup_snapshot.patch).
  // The engine has no Node startup snapshot (the renderer links
  // :node_snapshot_stub), so Node bootstraps each process from its sources.
  return node::Start(argc, argv);
}

}  // namespace domicile
