// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_COMMON_PLAYHEAD_H_
#define COMPONENTS_DOMICILE_COMMON_PLAYHEAD_H_

#include <algorithm>

#include "base/time/time.h"

namespace domicile {

// Where a video was when its page last said, and how it moves on from there.
// A page says only when it plays, pauses, seeks or changes speed.
//
// Header only, so Blink reads it and the tests need no Blink.
struct Playhead {
  // In seconds. A duration of 0 is unknown.
  double duration = 0;
  double position = 0;
  // Seconds of video a second.
  double rate = 0;
  bool playing = false;
  // When it was at `position`.
  base::TimeTicks at;
};

// Where the video is at `now`, in seconds.
inline double PlayheadAt(const Playhead& playhead, base::TimeTicks now) {
  if (!playhead.playing) {
    return playhead.position;
  }
  const double position = std::max(
      0., playhead.position + playhead.rate * (now - playhead.at).InSecondsF());
  return playhead.duration > 0 ? std::min(position, playhead.duration)
                               : position;
}

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_COMMON_PLAYHEAD_H_
