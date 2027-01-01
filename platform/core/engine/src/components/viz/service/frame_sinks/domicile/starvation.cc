// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/viz/service/frame_sinks/domicile/starvation.h"

#include <algorithm>

namespace viz::domicile {

base::TimeTicks StarvedAt(base::TimeTicks wanted_since,
                          base::TimeTicks source_since,
                          base::TimeTicks last_sent) {
  return source_since.is_null()
             ? wanted_since + base::Seconds(30)
             : std::max({wanted_since, source_since, last_sent}) +
                   base::Seconds(10);
}

}  // namespace viz::domicile
