// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/engine/sink_remakes.h"

#include <algorithm>

namespace domicile {

base::TimeDelta SinkRemakes::Closed(base::TimeTicks now) {
  if (last_closed_.is_null() || now - last_closed_ >= kLasted) {
    wait_ = base::TimeDelta();
  } else {
    wait_ = std::clamp(wait_ * 2, kShortest, kLongest);
  }
  last_closed_ = now;
  return wait_;
}

}  // namespace domicile
