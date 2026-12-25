// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "third_party/blink/renderer/modules/domicile/domicile_picture_in_picture_video.h"

#include "ui/gfx/geometry/rect_f.h"

namespace blink {

DomicilePictureInPictureVideo::DomicilePictureInPictureVideo(
    const domicile::mojom::blink::PictureInPictureVideo& video)
    : id_(video.id),
      window_(video.window),
      width_(video.size.width()),
      height_(video.size.height()),
      source_(video.source.IsEmpty()
                  ? nullptr
                  : DOMRectReadOnly::FromRectF(gfx::RectF(video.source))),
      can_play_(video.can_play),
      can_previous_track_(video.can_previous_track),
      can_next_track_(video.can_next_track),
      playhead_{.duration = video.duration,
                .position = video.position,
                .rate = video.playback_rate,
                .playing = video.playing,
                .at = video.position_at} {}

DomicilePictureInPictureVideo::~DomicilePictureInPictureVideo() = default;

void DomicilePictureInPictureVideo::Trace(Visitor* visitor) const {
  visitor->Trace(source_);
  ScriptWrappable::Trace(visitor);
}

}  // namespace blink
