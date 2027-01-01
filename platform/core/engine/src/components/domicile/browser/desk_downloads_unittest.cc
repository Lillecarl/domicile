// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_downloads.h"

#include <string>
#include <utility>

#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/test/task_environment.h"
#include "components/download/public/common/download_item.h"
#include "components/download/public/common/mock_download_item.h"
#include "testing/gmock/include/gmock/gmock.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace domicile {
namespace {

using download::DownloadItem;
using testing::_;
using testing::NiceMock;
using testing::Return;
using testing::ReturnRef;

class DeskDownloadsTest : public testing::Test {
 protected:
  DeskDownloadsTest() {
    ON_CALL(item_, GetGuid()).WillByDefault(ReturnRef(id_));
    ON_CALL(item_, GetTargetFilePath()).WillByDefault(ReturnRef(path_));
    ON_CALL(item_, GetTabUrl()).WillByDefault(ReturnRef(page_));
    Is(DownloadItem::IN_PROGRESS);
    downloads_.Add(&item_, "1",
                   base::BindRepeating(
                       [](DeskDownloadsTest* test, const DownloadItem&,
                          base::OnceCallback<void(bool)> answered) {
                         ++test->asked_;
                         test->answer_ = std::move(answered);
                       },
                       base::Unretained(this)),
                   base::BindOnce([](int* settled) { ++*settled; },
                                  base::Unretained(&settled_)));
  }

  int SettledAfterUpdate() {
    item_.NotifyObserversDownloadUpdated();
    task_environment_.RunUntilIdle();
    return settled_;
  }

  void Is(DownloadItem::DownloadState state) {
    ON_CALL(item_, GetState()).WillByDefault(Return(state));
  }

  void ArrivesInsecurely() {
    ON_CALL(item_, IsInsecure()).WillByDefault(Return(true));
    item_.NotifyObserversDownloadUpdated();
  }

  base::test::SingleThreadTaskEnvironment task_environment_;
  const std::string id_ = "a download";
  const base::FilePath no_path_;
  const base::FilePath path_{"/home/me/manual.pdf"};
  const GURL page_{"http://router.test/"};
  NiceMock<download::MockDownloadItem> item_;
  int asked_ = 0;
  int settled_ = 0;
  base::OnceCallback<void(bool)> answer_;
  DeskDownloads downloads_;
};

TEST_F(DeskDownloadsTest, AnInsecureDownloadFinishesOnceTheUserKeepsIt) {
  item_.NotifyObserversDownloadUpdated();
  EXPECT_EQ(asked_, 0);

  ArrivesInsecurely();
  item_.NotifyObserversDownloadUpdated();
  EXPECT_EQ(asked_, 1);

  EXPECT_CALL(item_, ValidateInsecureDownload());
  EXPECT_CALL(item_, Cancel(_)).Times(0);
  std::move(answer_).Run(true);
  task_environment_.RunUntilIdle();
}

TEST_F(DeskDownloadsTest, AnInsecureDownloadNotKeptIsCanceled) {
  ArrivesInsecurely();

  EXPECT_CALL(item_, ValidateInsecureDownload()).Times(0);
  EXPECT_CALL(item_, Cancel(/*from_user=*/true));
  // Unanswered, as when its window closes.
  answer_.Reset();
  task_environment_.RunUntilIdle();
}

TEST_F(DeskDownloadsTest, AnAnswerAfterTheDownloadFailedDoesNothing) {
  ArrivesInsecurely();
  Is(DownloadItem::INTERRUPTED);
  item_.NotifyObserversDownloadUpdated();

  EXPECT_CALL(item_, ValidateInsecureDownload()).Times(0);
  EXPECT_CALL(item_, Cancel(_)).Times(0);
  std::move(answer_).Run(true);
  task_environment_.RunUntilIdle();
}

TEST_F(DeskDownloadsTest, ADownloadSettlesOnceItHasAPlaceToGo) {
  ON_CALL(item_, GetTargetFilePath()).WillByDefault(ReturnRef(no_path_));
  EXPECT_EQ(SettledAfterUpdate(), 0);

  ON_CALL(item_, GetTargetFilePath()).WillByDefault(ReturnRef(path_));
  EXPECT_EQ(SettledAfterUpdate(), 1);
  EXPECT_EQ(SettledAfterUpdate(), 1);
}

TEST_F(DeskDownloadsTest, AnInsecureDownloadSettlesOnceTheUserKeepsIt) {
  ON_CALL(item_, IsInsecure()).WillByDefault(Return(true));
  EXPECT_EQ(SettledAfterUpdate(), 0);

  ON_CALL(item_, IsInsecure()).WillByDefault(Return(false));
  EXPECT_EQ(SettledAfterUpdate(), 1);
}

TEST_F(DeskDownloadsTest, ADownloadCanceledBeforeItHasAPlaceSettles) {
  ON_CALL(item_, GetTargetFilePath()).WillByDefault(ReturnRef(no_path_));
  Is(DownloadItem::CANCELLED);
  EXPECT_EQ(SettledAfterUpdate(), 1);
}

}  // namespace
}  // namespace domicile
