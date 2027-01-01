// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DESK_DOWNLOADS_H_
#define COMPONENTS_DOMICILE_BROWSER_DESK_DOWNLOADS_H_

#include <memory>
#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/observer_list.h"
#include "base/observer_list_types.h"
#include "base/scoped_multi_source_observation.h"
#include "components/domicile/browser/download_file_watch.h"
#include "components/domicile/mojom/downloads.mojom.h"
#include "components/download/public/common/download_item.h"

namespace domicile {

// The desk's downloads, across profiles, kept after the window that started
// each closes. See components/domicile/mojom/downloads.mojom.
//
// WebViewGuest adds each download its page starts. A DownloadItem is the
// profile's, and lives until the profile goes, so an entry outlives its page.
// A finished download leaves the list once its file leaves its path.
class DeskDownloads final : public download::DownloadItem::Observer {
 public:
  // A shell document listening.
  class Observer : public base::CheckedObserver {
   public:
    virtual void OnDownloadsChanged() = 0;
  };

  static DeskDownloads& Get();

  DeskDownloads();
  DeskDownloads(const DeskDownloads&) = delete;
  DeskDownloads& operator=(const DeskDownloads&) = delete;
  ~DeskDownloads() override;

  // Asks the user whether to keep a download that came unencrypted.
  using AskToKeep =
      base::RepeatingCallback<void(const download::DownloadItem& item,
                                   base::OnceCallback<void(bool)> answered)>;

  // Lists `item`, which the page of browser window `window` started. `window`
  // is empty for a <webview> that is not a browser window.
  //
  // Chrome holds an insecure download at its end until the user keeps it.
  // `ask_to_keep` runs once for one, as soon as it has a place to go.
  //
  // `settled` runs once `item` has nothing left to ask: it has a place to go
  // and is not held as insecure, or it ended.
  void Add(download::DownloadItem* item,
           const std::string& window,
           AskToKeep ask_to_keep,
           base::OnceClosure settled);

  // The listed downloads, oldest first. See IsListed in download_list.h.
  std::vector<mojom::DownloadPtr> List() const;

  // See mojom::Downloads.
  void Cancel(const std::string& id);
  void Remove(const std::string& id);
  void Clear();

  void AddObserver(Observer* observer);
  void RemoveObserver(Observer* observer);

 private:
  struct Entry {
    raw_ptr<download::DownloadItem> item;
    std::string window;
    // Null once it ran.
    AskToKeep ask_to_keep;
    // Null once it ran.
    base::OnceClosure settled;
    // Its file, once it finished.
    std::unique_ptr<DownloadFileWatch> file;
  };

  // download::DownloadItem::Observer:
  void OnDownloadUpdated(download::DownloadItem* item) override;
  void OnDownloadDestroyed(download::DownloadItem* item) override;

  // Asks whether to keep `item`, if it is insecure and was not asked about.
  void AskIfInsecure(download::DownloadItem* item);

  // Runs the entry's `settled` once `item` has nothing left to ask.
  void SettleIfAnswered(download::DownloadItem* item);

  // Finishes insecure download `id` or cancels it, as the user said.
  void Keep(const std::string& id, bool keep);

  // Watches the file of `item`'s entry, which finished. Watches again if its
  // path changed.
  void WatchFile(download::DownloadItem* item);

  // Stops listing download `id`, whose file left its path.
  void FileGone(const std::string& id);

  // Stops listing the entries `drop` picks, and tells the observers.
  template <typename Predicate>
  void Drop(Predicate drop);

  void Changed();

  std::vector<Entry> entries_;
  base::ScopedMultiSourceObservation<download::DownloadItem,
                                     download::DownloadItem::Observer>
      observations_{this};
  base::ObserverList<Observer> observers_;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DESK_DOWNLOADS_H_
