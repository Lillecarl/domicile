// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_downloads.h"

#include <algorithm>
#include <memory>
#include <utility>

#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/notreached.h"
#include "base/task/bind_post_task.h"
#include "base/task/sequenced_task_runner.h"
#include "components/domicile/browser/download_list.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "url/gurl.h"

namespace domicile {

namespace {

DownloadStage StageOf(download::DownloadItem::DownloadState state) {
  switch (state) {
    case download::DownloadItem::IN_PROGRESS:
      return DownloadStage::kInProgress;
    case download::DownloadItem::COMPLETE:
      return DownloadStage::kComplete;
    case download::DownloadItem::INTERRUPTED:
      return DownloadStage::kFailed;
    case download::DownloadItem::CANCELLED:
      return DownloadStage::kCanceled;
    case download::DownloadItem::MAX_DOWNLOAD_STATE:
      NOTREACHED();
  }
}

// The state of a listed download. A canceled one is never listed.
mojom::DownloadState StateOf(DownloadStage stage) {
  switch (stage) {
    case DownloadStage::kInProgress:
      return mojom::DownloadState::kInProgress;
    case DownloadStage::kComplete:
      return mojom::DownloadState::kComplete;
    case DownloadStage::kFailed:
      return mojom::DownloadState::kFailed;
    case DownloadStage::kCanceled:
      NOTREACHED();
  }
}

bool InProgress(const download::DownloadItem& item) {
  return item.GetState() == download::DownloadItem::IN_PROGRESS;
}

}  // namespace

// static
DeskDownloads& DeskDownloads::Get() {
  static base::NoDestructor<DeskDownloads> downloads;
  return *downloads;
}

DeskDownloads::DeskDownloads() = default;
DeskDownloads::~DeskDownloads() = default;

template <typename Predicate>
void DeskDownloads::Drop(Predicate drop) {
  std::erase_if(entries_, [this, &drop](const Entry& entry) {
    if (!drop(*entry.item)) {
      return false;
    }
    observations_.RemoveObservation(entry.item);
    return true;
  });
  Changed();
}

void DeskDownloads::Add(download::DownloadItem* item,
                        const std::string& window,
                        AskToKeep ask_to_keep,
                        base::OnceClosure settled) {
  entries_.push_back({.item = item,
                      .window = window,
                      .ask_to_keep = std::move(ask_to_keep),
                      .settled = std::move(settled)});
  observations_.AddObservation(item);
  // Logged for guard-webview-download.sh.
  LOG(INFO) << "domicile: the desk listed a download from browser window \""
            << window << "\".";
  Changed();
}

std::vector<mojom::DownloadPtr> DeskDownloads::List() const {
  std::vector<mojom::DownloadPtr> listed;
  for (const Entry& entry : entries_) {
    const download::DownloadItem& item = *entry.item;
    const DownloadStage stage = StageOf(item.GetState());
    if (!IsListed({.stage = stage,
                   .has_target = !item.GetTargetFilePath().empty()})) {
      continue;
    }
    listed.push_back(mojom::Download::New(
        item.GetGuid(), StateOf(stage), item.GetTargetFilePath().AsUTF8Unsafe(),
        item.GetReceivedBytes(), item.GetTotalBytes(), entry.window,
        item.GetTabUrl()));
  }
  return listed;
}

void DeskDownloads::Cancel(const std::string& id) {
  auto entry = std::ranges::find_if(entries_, [&id](const Entry& entry) {
    return entry.item->GetGuid() == id;
  });
  if (entry != entries_.end() && InProgress(*entry->item)) {
    // Its update drops it.
    entry->item->Cancel(/*user_cancel=*/true);
  }
}

void DeskDownloads::Remove(const std::string& id) {
  Drop([&id](const download::DownloadItem& item) {
    return item.GetGuid() == id && !InProgress(item);
  });
}

void DeskDownloads::Clear() {
  Drop([](const download::DownloadItem& item) { return !InProgress(item); });
}

void DeskDownloads::AddObserver(Observer* observer) {
  observers_.AddObserver(observer);
}

void DeskDownloads::RemoveObserver(Observer* observer) {
  observers_.RemoveObserver(observer);
}

void DeskDownloads::OnDownloadUpdated(download::DownloadItem* item) {
  // First, because a canceled download's entry goes below.
  SettleIfAnswered(item);
  switch (item->GetState()) {
    case download::DownloadItem::IN_PROGRESS:
      AskIfInsecure(item);
      Changed();
      break;
    case download::DownloadItem::INTERRUPTED:
      Changed();
      break;
    case download::DownloadItem::COMPLETE:
      WatchFile(item);
      Changed();
      break;
    case download::DownloadItem::CANCELLED:
      // Never listed again, so not kept.
      Drop([item](const download::DownloadItem& listed) {
        return &listed == item;
      });
      break;
    case download::DownloadItem::MAX_DOWNLOAD_STATE:
      NOTREACHED();
  }
}

void DeskDownloads::AskIfInsecure(download::DownloadItem* item) {
  auto entry = std::ranges::find_if(
      entries_, [item](const Entry& entry) { return entry.item == item; });
  if (!item->IsInsecure() || entry->ask_to_keep.is_null()) {
    return;
  }
  // Answered on a later task: this runs while the item tells its observers,
  // and keeping or canceling it tells them again. Not kept if the window closes
  // unanswered. Unretained: DeskDownloads is never destroyed.
  auto keep = mojo::WrapCallbackWithDefaultInvokeIfNotRun(
      base::BindPostTaskToCurrentDefault(
          base::BindOnce(&DeskDownloads::Keep, base::Unretained(this),
                         item->GetGuid())),
      false);
  std::exchange(entry->ask_to_keep, {}).Run(*item, std::move(keep));
}

void DeskDownloads::SettleIfAnswered(download::DownloadItem* item) {
  if (InProgress(*item) &&
      (item->GetTargetFilePath().empty() || item->IsInsecure())) {
    return;
  }
  auto entry = std::ranges::find_if(
      entries_, [item](const Entry& entry) { return entry.item == item; });
  if (!entry->settled.is_null()) {
    // On a later task: this runs while the item tells its observers, and the
    // closure may close the page that started it.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, std::move(entry->settled));
  }
}

void DeskDownloads::Keep(const std::string& id, bool keep) {
  auto entry = std::ranges::find_if(entries_, [&id](const Entry& entry) {
    return entry.item->GetGuid() == id;
  });
  // Canceled or failed while the user was asked.
  if (entry == entries_.end() || !InProgress(*entry->item)) {
    return;
  }
  LOG(INFO) << "domicile: an insecure download was "
            << (keep ? "kept." : "not kept.");
  if (keep) {
    entry->item->ValidateInsecureDownload();
  } else {
    entry->item->Cancel(/*user_cancel=*/true);
  }
}

void DeskDownloads::WatchFile(download::DownloadItem* item) {
  auto entry = std::ranges::find_if(
      entries_, [item](const Entry& entry) { return entry.item == item; });
  const base::FilePath& path = item->GetTargetFilePath();
  if (entry->file == nullptr || entry->file->path() != path) {
    // Unretained: the entry owns the watch, which never runs `gone` once
    // destroyed, and DeskDownloads is never destroyed.
    entry->file = std::make_unique<DownloadFileWatch>(
        path, base::BindOnce(&DeskDownloads::FileGone, base::Unretained(this),
                             item->GetGuid()));
  }
}

void DeskDownloads::FileGone(const std::string& id) {
  VLOG(1) << "domicile: a finished download's file left its path, so the "
             "desk stopped listing it.";
  // Destroys the watch that called this.
  Drop([&id](const download::DownloadItem& item) {
    return item.GetGuid() == id;
  });
}

void DeskDownloads::OnDownloadDestroyed(download::DownloadItem* item) {
  Drop([item](const download::DownloadItem& listed) {
    return &listed == item;
  });
}

void DeskDownloads::Changed() {
  for (Observer& observer : observers_) {
    observer.OnDownloadsChanged();
  }
}

}  // namespace domicile
