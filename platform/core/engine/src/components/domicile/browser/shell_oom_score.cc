// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/shell_oom_score.h"

#include <algorithm>
#include <string>

#include "base/check.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/location.h"
#include "base/process/process.h"
#include "base/process/process_handle.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/task/thread_pool.h"
#include "components/domicile/browser/shell_death.h"
#include "url/gurl.h"

namespace domicile {
namespace {

void GiveTheBrowsersScore(base::ProcessHandle renderer, SetOomScore set) {
  std::string read;
  CHECK(base::ReadFileToString(base::FilePath("/proc/self/oom_score_adj"),
                               &read));
  int browser = 0;
  CHECK(base::StringToInt(base::TrimWhitespaceASCII(read, base::TRIM_ALL),
                          &browser))
      << "domicile: /proc/self/oom_score_adj is not a number: " << read;
  set(renderer, std::max(browser, 0));
}

}  // namespace

void KeepTheShellAliveUnderLowMemory(const GURL& page,
                                     const base::Process& renderer,
                                     SetOomScore set) {
  if (IsTheShellsPage(page)) {
    // A page commits only once its renderer has launched: the browser holds
    // the renderer's channel until then.
    CHECK(renderer.IsValid()) << "domicile: the shell's page committed in a "
                                 "renderer that has not launched";
    base::ThreadPool::PostTask(
        FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_BLOCKING},
        base::BindOnce(&GiveTheBrowsersScore, renderer.Handle(), set));
  }
}

}  // namespace domicile
