// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DESK_SERIAL_H_
#define COMPONENTS_DOMICILE_BROWSER_DESK_SERIAL_H_

#include <stdint.h>

namespace domicile {

// The serial of the newest press or key the desk's focus owner numbered (see
// DeskFocus::Serial), or 0 before the first.
//
// A chord, gesture or modifier tap the browser matches reaches the shell over
// its channel, not as an input event, so the channel sends this with it. The
// shell's next ask for the keys then counts as made after that input.
//
// Process-wide and atomic: the owner writes it on the UI thread, and gestures
// are matched on the input thread. A key held behind a press is matched when
// it goes, so its chord can carry a newer press's serial.
class DeskSerial {
 public:
  static uint64_t Current();
  static void Set(uint64_t serial);
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DESK_SERIAL_H_
