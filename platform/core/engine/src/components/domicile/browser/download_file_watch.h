// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DOWNLOAD_FILE_WATCH_H_
#define COMPONENTS_DOMICILE_BROWSER_DOWNLOAD_FILE_WATCH_H_

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "base/threading/sequence_bound.h"

namespace domicile {

// Watches a finished download's file, and says once nothing is at its path:
// moved, renamed or deleted. DeskDownloads stops listing it then.
//
// Watches with inotify on a blocking sequence, since adding a watch blocks.
// Looks once as it starts, so a file gone before the watch is caught too.
class DownloadFileWatch final {
 public:
  // Runs `gone` on this sequence, at most once, and never after this watch is
  // destroyed.
  DownloadFileWatch(const base::FilePath& path, base::OnceClosure gone);
  DownloadFileWatch(const DownloadFileWatch&) = delete;
  DownloadFileWatch& operator=(const DownloadFileWatch&) = delete;
  ~DownloadFileWatch();

  const base::FilePath& path() const { return path_; }

 private:
  class Watcher;

  void Gone();

  base::FilePath path_;
  base::OnceClosure gone_;
  base::SequenceBound<Watcher> watcher_;
  base::WeakPtrFactory<DownloadFileWatch> weak_factory_{this};
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DOWNLOAD_FILE_WATCH_H_
