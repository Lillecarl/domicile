// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_VIZ_SERVICE_FRAME_SINKS_DOMICILE_STARVATION_H_
#define COMPONENTS_VIZ_SERVICE_FRAME_SINKS_DOMICILE_STARVATION_H_

#include "base/time/time.h"

namespace viz::domicile {

// When a frame sink that has wanted begin frames since `wanted_since` and got
// none counts as starved. `source_since` is when it got its begin frame
// source and `last_sent` when it last got a begin frame; null for none.
//
// A sink under a display is starved 10 s after the latest of the three:
// lighting or unplugging a monitor holds every sink's for some 4 s, which is no
// stall. One under no display gets a source once it is embedded, so it is
// starved only 30 s after it wanted begin frames.
base::TimeTicks StarvedAt(base::TimeTicks wanted_since,
                          base::TimeTicks source_since,
                          base::TimeTicks last_sent);

}  // namespace viz::domicile

#endif  // COMPONENTS_VIZ_SERVICE_FRAME_SINKS_DOMICILE_STARVATION_H_
