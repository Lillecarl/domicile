// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_COMMON_PAGE_SCREENS_H_
#define COMPONENTS_DOMICILE_COMMON_PAGE_SCREENS_H_

#include <vector>

#include "cc/domicile/display_regions.h"
#include "ui/display/screen_info.h"
#include "ui/display/screen_infos.h"

namespace domicile {

// The screens getScreenDetails() lists, of the `infos` a page's widget has.
//
// `DeskScreenInfos` lists every monitor beside the current screen, for the
// page's tiles. The current screen is then the monitor a page is on, so that
// monitor's own entry is left out.
//
// Header only, so Blink reads it and the tests need no Blink.
inline display::ScreenInfos PageScreens(display::ScreenInfos infos) {
  const gfx::Rect current = infos.current().rect;
  std::erase_if(infos.screen_infos, [&](const display::ScreenInfo& screen) {
    return screen.label == cc::kDomicileDisplayLabel && screen.rect == current;
  });
  return infos;
}

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_COMMON_PAGE_SCREENS_H_
