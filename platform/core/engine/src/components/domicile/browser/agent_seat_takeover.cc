// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/agent_seat_takeover.h"

namespace domicile {

std::optional<Takeover> TakenBy(PersonInput input,
                                bool pointing,
                                bool typing,
                                bool held) {
  switch (input) {
    case PersonInput::kPointerMoved:
      return std::nullopt;
    case PersonInput::kPressed:
      return pointing || typing || held
                 ? std::optional(Takeover{.keyboard = typing})
                 : std::nullopt;
    case PersonInput::kKeyDelivered:
      return typing || (held && !pointing)
                 ? std::optional(Takeover{.keyboard = true})
                 : std::nullopt;
  }
}

}  // namespace domicile
