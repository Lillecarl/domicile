// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DESK_SERIAL_H_
#define COMPONENTS_DOMICILE_BROWSER_DESK_SERIAL_H_

#include <stdint.h>

namespace domicile {

// The serials of the desk's inputs (see DeskFocus::Serial).
//
// A chord, gesture or modifier tap the browser matches reaches the shell over
// its channel, not as an input event, so the channel sends `Current` with it.
// The shell's next ask for the keys then counts as made after that input.
//
// Process-wide and atomic: every monitor's page numbers its inputs from the
// one counter, as the renderer keeps one newest serial for them all. The
// owners write on the UI thread, and gestures are matched on the input
// thread.
class DeskSerial {
 public:
  // A serial larger than every one before.
  static uint64_t Next();

  // The serial of the input being matched now, or 0 before the first.
  static uint64_t Current();
  static void Set(uint64_t serial);
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DESK_SERIAL_H_
