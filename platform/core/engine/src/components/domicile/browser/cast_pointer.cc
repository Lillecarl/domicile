// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/cast_pointer.h"

#include <utility>

#include "base/check.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/task/bind_post_task.h"
#include "third_party/skia/include/core/SkImageInfo.h"
#include "third_party/skia/include/core/SkPixmap.h"
#include "ui/gfx/geometry/point_conversions.h"
#include "ui/gfx/geometry/size_f.h"

namespace domicile {

namespace {

// `at` on the desk page, in `monitor`'s logical pixels, or `std::nullopt` off
// it. The page is laid out in the same logical pixels on every monitor, so
// only its corner differs.
std::optional<gfx::PointF> OnMonitor(const std::optional<gfx::PointF>& at,
                                     const CastMonitor& monitor) {
  if (!at) {
    return std::nullopt;
  }
  const gfx::PointF on = *at + monitor.page.OffsetFromOrigin();
  if (!gfx::Rect(monitor.size).Contains(gfx::ToFlooredPoint(on))) {
    return std::nullopt;
  }
  return on;
}

}  // namespace

gfx::RectF CastPointerBounds(const std::optional<gfx::PointF>& at,
                             const ui::DeskCursorImage& image,
                             const CastMonitor& monitor) {
  const std::optional<gfx::PointF> on = OnMonitor(at, monitor);
  if (!on || image.hidden()) {
    return gfx::RectF();
  }
  const float density = 1.0f / image.scale;
  gfx::RectF drawn(*on - gfx::ScalePoint(gfx::PointF(image.hotspot), density)
                             .OffsetFromOrigin(),
                   gfx::ScaleSize(gfx::SizeF(image.size), density));
  return gfx::ScaleRect(drawn, 1.0f / monitor.size.width(),
                        1.0f / monitor.size.height());
}

SkBitmap CastPointerBitmap(const ui::DeskCursorImage& image) {
  SkBitmap bitmap;
  if (image.hidden()) {
    return bitmap;
  }
  const SkImageInfo info =
      SkImageInfo::Make(image.size.width(), image.size.height(),
                        kBGRA_8888_SkColorType, kPremul_SkAlphaType);
  CHECK_EQ(image.bgra.size(), info.computeMinByteSize());
  bitmap.allocPixels(info);
  CHECK(bitmap.writePixels(
      SkPixmap(info, image.bgra.data(), info.minRowBytes())));
  return bitmap;
}

CastPointer::CastPointer(DeskPointer& pointer,
                         ui::DeskCursorImageSource& images,
                         MonitorNow monitor,
                         base::RepeatingClosure changed)
    : pointer_(pointer),
      images_(images),
      monitor_(std::move(monitor)),
      changed_(std::move(changed)) {
  const base::RepeatingClosure heard = base::BindPostTaskToCurrentDefault(
      base::BindRepeating(&CastPointer::Changed, weak_factory_.GetWeakPtr()));
  moves_ = pointer_->AddListener(base::IgnoreArgs<const DeskPointerAt&>(heard));
  looks_ =
      images_->AddListener(base::IgnoreArgs<const ui::DeskCursorImage&>(heard));
}

CastPointer::~CastPointer() {
  pointer_->RemoveListener(moves_);
  images_->RemoveListener(looks_);
}

std::optional<gfx::PointF> CastPointer::At() const {
  return OnMonitor(pointer_->Now().at, monitor_.Run());
}

ui::DeskCursorImage CastPointer::Image() const {
  return images_->current().value_or(ui::DeskCursorImage());
}

gfx::RectF CastPointer::Bounds() const {
  return CastPointerBounds(pointer_->Now().at, Image(), monitor_.Run());
}

void CastPointer::Changed() {
  changed_.Run();
}

}  // namespace domicile
