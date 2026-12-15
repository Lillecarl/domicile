// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/download_file_watch.h"

#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/files/scoped_temp_dir.h"
#include "base/test/task_environment.h"
#include "base/test/test_future.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

class DownloadFileWatchTest : public testing::Test {
 protected:
  void SetUp() override {
    ASSERT_TRUE(dir_.CreateUniqueTempDir());
    ASSERT_TRUE(base::WriteFile(file(), "a finished download"));
  }

  base::FilePath file() const {
    return dir_.GetPath().AppendASCII("download.txt");
  }

  base::test::TaskEnvironment task_environment_;
  base::ScopedTempDir dir_;
};

TEST_F(DownloadFileWatchTest, SaysWhenTheFileIsDeleted) {
  base::test::TestFuture<void> gone;
  DownloadFileWatch watch(file(), gone.GetCallback());
  // Starts the watch before the file goes.
  task_environment_.RunUntilIdle();

  ASSERT_TRUE(base::DeleteFile(file()));

  EXPECT_TRUE(gone.Wait());
}

TEST_F(DownloadFileWatchTest, SaysWhenTheFileIsMoved) {
  base::test::TestFuture<void> gone;
  DownloadFileWatch watch(file(), gone.GetCallback());
  task_environment_.RunUntilIdle();

  ASSERT_TRUE(base::Move(file(), dir_.GetPath().AppendASCII("moved-away.txt")));

  EXPECT_TRUE(gone.Wait());
}

TEST_F(DownloadFileWatchTest, SaysWhenTheFileWasGoneBeforeTheWatch) {
  ASSERT_TRUE(base::DeleteFile(file()));
  base::test::TestFuture<void> gone;

  DownloadFileWatch watch(file(), gone.GetCallback());

  EXPECT_TRUE(gone.Wait());
}

TEST_F(DownloadFileWatchTest, KeepsQuietWhileTheFileIsThere) {
  base::test::TestFuture<void> gone;
  DownloadFileWatch watch(file(), gone.GetCallback());

  // Runs the watch's first look at the path.
  task_environment_.RunUntilIdle();

  EXPECT_FALSE(gone.IsReady());
}

}  // namespace
}  // namespace domicile
