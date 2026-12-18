// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_AGENT_SEAT_TAKEOVER_H_
#define COMPONENTS_DOMICILE_BROWSER_AGENT_SEAT_TAKEOVER_H_

#include <optional>

namespace domicile {

// The person's own input in a browser window, as the agent seats in the pages
// hear it. See chrome/browser/domicile/domicile_agent_input.h.
enum class PersonInput {
  // Their pointer moved over the window, with or without a button down.
  kPointerMoved,
  // They pressed a button or touched the screen there.
  kPressed,
  // A key reached the window's page: not a modifier, a repeat, or a chord the
  // shell grabbed (WebViewGuest's KeyDelivered).
  kKeyDelivered,
};

// What the person's input takes from an agent seat in the window.
struct Takeover {
  // The seat's keyboard goes too, and the window is the person's until they
  // give it back.
  bool keyboard = false;
};

// What `input` in a browser window takes from an agent seat that points at it
// when `pointing`, types in it when `typing`, and holds it when `held` (the
// seat's `holds`: also every window it used, by ref or before): nothing, or
// the window. Only real use takes it: a press, a touch, or a key the page
// gets. Moving over the window, or the shell's own keys passing over it as
// focus moves, takes nothing; nor does a key in a window the seat points in
// but doesn't type in.
std::optional<Takeover> TakenBy(PersonInput input,
                                bool pointing,
                                bool typing,
                                bool held);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_AGENT_SEAT_TAKEOVER_H_
