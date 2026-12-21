// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/shell_oom_score.h"

#include <algorithm>
#include <string>

#include "base/check.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/process/memory.h"
#include "base/process/process.h"
#include "base/process/process_handle.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/test/multiprocess_test.h"
#include "base/test/task_environment.h"
#include "base/test/test_timeouts.h"
#include "base/threading/platform_thread.h"
#include "components/domicile/common/domicile_scheme.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "testing/multiprocess_func_list.h"
#include "url/gurl.h"
#include "url/url_util.h"

namespace domicile {
namespace {

// What Chrome gives every renderer it launches
// (content::kLowestRendererOomScore).
constexpr int kRendererScore = 300;

// `pid`'s oom_score_adj, as the kernel prints it.
std::string ScoreOf(base::ProcessId pid) {
  std::string score;
  CHECK(base::ReadFileToString(base::FilePath("/proc")
                                   .Append(base::NumberToString(pid))
                                   .Append("oom_score_adj"),
                               &score));
  return std::string(base::TrimWhitespaceASCII(score, base::TRIM_ALL));
}

class ShellOomScoreTest : public base::MultiProcessTest {
 protected:
  // Registered as the engine does, so domicile:// URLs have a host.
  ShellOomScoreTest() {
    url::AddStandardScheme(kDomicileScheme, url::SCHEME_WITH_HOST);
  }

  ~ShellOomScoreTest() override {
    if (renderer_.IsValid()) {
      CHECK(renderer_.Terminate(0, true));
    }
  }

  // A child standing in for a renderer, at the score Chrome launches one at.
  const base::Process& LaunchRenderer() {
    renderer_ = SpawnChild("StandInRenderer");
    CHECK(renderer_.IsValid());
    CHECK(base::AdjustOOMScore(renderer_.Pid(), kRendererScore));
    return renderer_;
  }

  base::test::TaskEnvironment task_environment_;

 private:
  url::ScopedSchemeRegistryForTests scheme_registry_;
  base::Process renderer_;
};

// Sets the score as Chrome does without the setuid sandbox.
void SetByProc(base::ProcessHandle renderer, int score) {
  CHECK(base::AdjustOOMScore(renderer, score));
}

MULTIPROCESS_TEST_MAIN(StandInRenderer) {
  base::PlatformThread::Sleep(TestTimeouts::action_max_timeout());
  return 0;
}

TEST_F(ShellOomScoreTest, TheShellsRendererTakesTheBrowsersScore) {
  int own = 0;
  ASSERT_TRUE(base::StringToInt(ScoreOf(base::GetCurrentProcId()), &own));
  // Never below 0, which Chrome's setters refuse.
  const std::string browser = base::NumberToString(std::max(own, 0));
  // Otherwise a renderer left alone would pass.
  ASSERT_NE(browser, base::NumberToString(kRendererScore));
  const base::Process& renderer = LaunchRenderer();

  KeepTheShellAliveUnderLowMemory(GURL("domicile://shell/"), renderer,
                                  &SetByProc);
  task_environment_.RunUntilIdle();

  EXPECT_EQ(ScoreOf(renderer.Pid()), browser);
}

TEST_F(ShellOomScoreTest, AnyOtherPagesRendererKeepsAPagesScore) {
  const base::Process& renderer = LaunchRenderer();

  KeepTheShellAliveUnderLowMemory(
      GURL("domicile://app-3f34b27d8967e876d882c16c62df92be/"), renderer,
      &SetByProc);
  KeepTheShellAliveUnderLowMemory(GURL("https://example.com/"), renderer,
                                  &SetByProc);
  task_environment_.RunUntilIdle();

  EXPECT_EQ(ScoreOf(renderer.Pid()), base::NumberToString(kRendererScore));
}

}  // namespace
}  // namespace domicile
