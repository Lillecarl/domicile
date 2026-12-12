// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/window_left_page.h"

#include <utility>

#include "base/check.h"
#include "base/no_destructor.h"

namespace domicile {

namespace {

WindowLeftPageSink& Slot() {
  static base::NoDestructor<WindowLeftPageSink> sink;
  return *sink;
}

}  // namespace

void SetWindowLeftPageSink(WindowLeftPageSink sink) {
  CHECK(Slot().is_null() || sink.is_null());
  Slot() = std::move(sink);
}

void WindowLeftPage(const Page& page, const std::string& window) {
  if (!Slot().is_null()) {
    Slot().Run(page, window);
  }
}

}  // namespace domicile
