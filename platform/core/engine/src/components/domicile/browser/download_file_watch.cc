// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/download_file_watch.h"

#include <utility>

#include "base/files/file_path_watcher.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/task/bind_post_task.h"
#include "base/task/thread_pool.h"

namespace domicile {

// The inotify side, on a blocking sequence.
class DownloadFileWatch::Watcher final {
 public:
  // `gone` posts back to the watch's sequence.
  Watcher(const base::FilePath& path, base::OnceClosure gone)
      : path_(path), gone_(std::move(gone)) {
    if (!watcher_.Watch(
            path_, base::FilePathWatcher::Type::kNonRecursive,
            base::BindRepeating(&Watcher::Changed, base::Unretained(this)))) {
      // Most often the user's inotify watches are used up.
      LOG(ERROR) << "domicile: could not watch a finished download's file, so "
                    "the desk keeps listing it if it is moved or deleted.";
    }
    Look();
  }

 private:
  void Changed(const base::FilePath& path, bool error) {
    if (error) {
      LOG(ERROR) << "domicile: the watch on a finished download's file "
                    "failed, so the desk keeps listing it if it is moved or "
                    "deleted.";
    }
    Look();
  }

  void Look() {
    if (!gone_.is_null() && !base::PathExists(path_)) {
      std::move(gone_).Run();
    }
  }

  const base::FilePath path_;
  base::OnceClosure gone_;
  base::FilePathWatcher watcher_;
};

DownloadFileWatch::DownloadFileWatch(const base::FilePath& path,
                                     base::OnceClosure gone)
    : path_(path), gone_(std::move(gone)) {
  // In the body: the weak pointer needs weak_factory_, the last member.
  // USER_VISIBLE: the downloads list shows the result. A BEST_EFFORT task
  // waits until the pool has spare threads, so a busy browser kept a deleted
  // download listed long after it was gone.
  watcher_ = base::SequenceBound<Watcher>(
      base::ThreadPool::CreateSequencedTaskRunner(
          {base::MayBlock(), base::TaskPriority::USER_VISIBLE,
           base::TaskShutdownBehavior::SKIP_ON_SHUTDOWN}),
      path,
      base::BindPostTaskToCurrentDefault(base::BindOnce(
          &DownloadFileWatch::Gone, weak_factory_.GetWeakPtr())));
}

DownloadFileWatch::~DownloadFileWatch() = default;

void DownloadFileWatch::Gone() {
  // `gone_` may destroy this watch, so nothing after it.
  std::move(gone_).Run();
}

}  // namespace domicile
