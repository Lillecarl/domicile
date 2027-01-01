// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_CAST_POINTER_H_
#define COMPONENTS_DOMICILE_BROWSER_CAST_POINTER_H_

#include <optional>

#include "base/functional/callback.h"
#include "base/memory/raw_ref.h"
#include "base/memory/weak_ptr.h"
#include "components/domicile/browser/desk_pointer.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/base/cursor/domicile/desk_cursor_image.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/gfx/geometry/size.h"

namespace domicile {

// A monitor being cast, in its own logical pixels.
struct CastMonitor {
  gfx::Size size;
  // The desk page's bounds, which reach past `size` on a desk of several.
  gfx::Rect page;
};

// Where to draw `image` on `monitor`, as fractions of its size, for a pointer
// at `at` on the desk page. Empty while the pointer is hidden, off the desk or
// on another monitor.
gfx::RectF CastPointerBounds(const std::optional<gfx::PointF>& at,
                             const ui::DeskCursorImage& image,
                             const CastMonitor& monitor);

// `image` as the bitmap a viz capture overlay takes.
SkBitmap CastPointerBitmap(const ui::DeskCursorImage& image);

// The desk's pointer, for a cast that viz captures from one monitor's window.
//
// Chromium draws the pointer into such a capture from the mouse events its
// window hears. On a desk only the host's window hears any, wherever the
// pointer is (docs/architecture/ONE-PAGE-FOR-THE-DESK.md), so this reads the
// pointer the compositor's own casts draw instead.
//
// Lives on one sequence. `pointer` and `images` must outlive it.
class CastPointer {
 public:
  // The monitor as it is now: a cast's virtual monitor can be resized.
  using MonitorNow = base::RepeatingCallback<CastMonitor()>;

  // Calls `changed`, in a task of its own, after the pointer moves or looks
  // different.
  CastPointer(DeskPointer& pointer,
              ui::DeskCursorImageSource& images,
              MonitorNow monitor,
              base::RepeatingClosure changed);
  CastPointer(const CastPointer&) = delete;
  CastPointer& operator=(const CastPointer&) = delete;
  ~CastPointer();

  // Where the pointer is on the monitor, in its logical pixels, or
  // `std::nullopt` off it.
  std::optional<gfx::PointF> At() const;

  // The pointer's image. Hidden before the platform first sets one.
  ui::DeskCursorImage Image() const;

  // `CastPointerBounds` of the two on the monitor.
  gfx::RectF Bounds() const;

 private:
  void Changed();

  const raw_ref<DeskPointer> pointer_;
  const raw_ref<ui::DeskCursorImageSource> images_;
  const MonitorNow monitor_;
  const base::RepeatingClosure changed_;
  DeskPointer::ListenerId moves_ = 0;
  ui::DeskCursorImageSource::ListenerId looks_ = 0;
  base::WeakPtrFactory<CastPointer> weak_factory_{this};
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_CAST_POINTER_H_
