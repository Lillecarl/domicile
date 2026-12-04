// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef THIRD_PARTY_BLINK_RENDERER_MODULES_DOMICILE_DOMICILE_FOCUS_REGIONS_H_
#define THIRD_PARTY_BLINK_RENDERER_MODULES_DOMICILE_DOMICILE_FOCUS_REGIONS_H_

#include <optional>

#include "components/domicile/mojom/shell_focus.mojom-blink.h"
#include "third_party/blink/renderer/core/frame/local_frame_view.h"
#include "third_party/blink/renderer/platform/heap/garbage_collected.h"
#include "third_party/blink/renderer/platform/heap/member.h"
#include "third_party/blink/renderer/platform/mojo/heap_mojo_remote.h"
#include "third_party/blink/renderer/platform/wtf/vector.h"
#include "ui/gfx/geometry/rect_f.h"

namespace blink {

class LocalDOMWindow;

// Tells the browser where in the shell's document a press takes the focus,
// after each rendering update that moved it. See shell_focus.mojom and
// core/html/domicile/domicile_focus_policy.h.
//
// After every update, not on a timer: the browser must decide a press by what
// was drawn. Walking the document each frame costs a flat-tree walk of the
// shell, which is small; a message goes only when a region changed.
class DomicileFocusRegions final
    : public GarbageCollected<DomicileFocusRegions>,
      public LocalFrameView::LifecycleNotificationObserver {
 public:
  explicit DomicileFocusRegions(LocalDOMWindow&);

  // Binds to the browser and publishes from the next update on. Once.
  void Start();

  // LocalFrameView::LifecycleNotificationObserver:
  void DidFinishLifecycleUpdate(const LocalFrameView&) override;

  void Trace(Visitor*) const override;

 private:
  Member<LocalDOMWindow> window_;
  HeapMojoRemote<domicile::mojom::blink::ShellFocus> browser_;
  // What the browser holds; nothing before the first message.
  std::optional<Vector<gfx::RectF>> sent_;
};

}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_MODULES_DOMICILE_DOMICILE_FOCUS_REGIONS_H_
