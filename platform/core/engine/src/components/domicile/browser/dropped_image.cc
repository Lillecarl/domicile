// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/dropped_image.h"

namespace domicile {

bool DropGivesImage(DragStart start, bool image_readable_by_source) {
  switch (start) {
    case DragStart::kElsewhere:
    case DragStart::kOtherPage:
      return true;
    case DragStart::kSamePage:
      return image_readable_by_source;
  }
}

}  // namespace domicile
