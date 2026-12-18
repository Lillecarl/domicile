// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_RENDERER_PAGE_MATCHES_AGENT_H_
#define COMPONENTS_DOMICILE_RENDERER_PAGE_MATCHES_AGENT_H_

#include <cstdint>
#include <string>

#include "base/memory/weak_ptr.h"
#include "components/domicile/mojom/page_matches.mojom.h"
#include "content/public/renderer/render_frame_observer.h"
#include "mojo/public/cpp/bindings/associated_receiver_set.h"

namespace domicile {

// A frame's count of a selector's matches, in the renderer, as
// mojom::PageMatches says: answered once the page changes it. Each ask runs
// NextCountScript in Chrome's internal isolated world and awaits its promise,
// which a MutationObserver settles, so nothing runs while the page is still.
// The document going settles it with nothing. Every frame has one.
class PageMatchesAgent final : public content::RenderFrameObserver,
                               public mojom::PageMatches {
 public:
  // Gives `frame` one. The frame owns it.
  static void Attach(content::RenderFrame* frame);

  PageMatchesAgent(const PageMatchesAgent&) = delete;
  PageMatchesAgent& operator=(const PageMatchesAgent&) = delete;
  ~PageMatchesAgent() override;

  // content::RenderFrameObserver:
  void OnDestruct() override;

  // mojom::PageMatches:
  void NextCount(const std::string& selector,
                 int32_t count,
                 NextCountCallback callback) override;

 private:
  explicit PageMatchesAgent(content::RenderFrame* frame);

  void Bind(mojo::PendingAssociatedReceiver<mojom::PageMatches> receiver);

  // Each ask gets a fresh pipe, so several can wait at once.
  mojo::AssociatedReceiverSet<mojom::PageMatches> receivers_;
  base::WeakPtrFactory<PageMatchesAgent> weak_factory_{this};
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_RENDERER_PAGE_MATCHES_AGENT_H_
