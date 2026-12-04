// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/window_keys.h"

namespace domicile {

WindowKeys::WindowKeys() = default;
WindowKeys::~WindowKeys() = default;

WindowKeys::Decision WindowKeys::Decide(const Key& key,
                                        const std::string& window,
                                        bool claimed) {
  return Decision();
}

}  // namespace domicile
