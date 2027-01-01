// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "content/browser/domicile/domicile_cast_pointer.h"

#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "components/domicile/browser/cast_pointer.h"
#include "components/domicile/browser/desk_pointer.h"
#include "content/public/browser/domicile_desk.h"
#include "ui/aura/window.h"
#include "ui/aura/window_tracker.h"
#include "ui/base/cursor/domicile/desk_cursor_image.h"
#include "ui/gfx/geometry/rect.h"

namespace content {

namespace {

// The monitor `root` shows, or one of no size, which no pointer is on, once
// the window is gone.
domicile::CastMonitor MonitorOf(aura::WindowTracker* root) {
  if (root->windows().empty()) {
    return domicile::CastMonitor();
  }
  aura::Window* const window = root->windows().front();
  return domicile::CastMonitor{
      .size = window->bounds().size(),
      .page = GetDomicileDeskPageBounds(window).value_or(gfx::Rect())};
}

}  // namespace

std::unique_ptr<domicile::CastPointer> DomicileCastPointerOn(
    aura::Window* root,
    base::RepeatingClosure changed) {
  if (!GetDomicileDeskPageBounds(root)) {
    return nullptr;
  }
  auto tracked = std::make_unique<aura::WindowTracker>();
  tracked->Add(root);
  return std::make_unique<domicile::CastPointer>(
      domicile::DeskPointer::Get(), ui::DeskCursorImageSource::Get(),
      base::BindRepeating(&MonitorOf, base::Owned(std::move(tracked))),
      std::move(changed));
}

}  // namespace content
