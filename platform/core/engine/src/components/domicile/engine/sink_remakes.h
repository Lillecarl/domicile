// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_ENGINE_SINK_REMAKES_H_
#define COMPONENTS_DOMICILE_ENGINE_SINK_REMAKES_H_

#include "base/time/time.h"

namespace domicile {

// Says how long to wait before a surface makes its frame sink again, once the
// sink closed with its GPU process. The first is made at once. While none
// lasts, as when no GPU process has started yet, each waits longer than the
// one before, up to kLongest.
class SinkRemakes {
 public:
  static constexpr base::TimeDelta kShortest = base::Milliseconds(10);
  static constexpr base::TimeDelta kLongest = base::Milliseconds(250);
  // A sink that closes this long after the one before it had lasted.
  static constexpr base::TimeDelta kLasted = base::Seconds(1);

  // The sink closed at `now`. Returns the wait before the next one.
  base::TimeDelta Closed(base::TimeTicks now);

 private:
  // Null until a sink closes.
  base::TimeTicks last_closed_;
  base::TimeDelta wait_;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_ENGINE_SINK_REMAKES_H_
