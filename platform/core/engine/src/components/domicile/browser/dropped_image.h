// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DROPPED_IMAGE_H_
#define COMPONENTS_DOMICILE_BROWSER_DROPPED_IMAGE_H_

namespace domicile {

// Where a drop's target page stands to the page its drag started in.
enum class DragStart {
  // Outside the view the drop lands in: another program, another top-level
  // page, or no drag at all.
  kElsewhere,
  // The target's own page.
  kSamePage,
  // Another page under the same view. <webview>s and Electron windows are
  // guests of the shell's page, so every drag between two of them is this.
  kOtherPage,
};

// Whether a drop gives the target page the dragged image's bytes, as a File.
//
// Only the page the image came from is refused one its frame could not read
// (crbug.com/1264873). Another page gets it, as a Chrome tab gets an image
// dragged from another tab: otherwise a drop into a <webview> or an Electron
// window carries the image's link and no image.
bool DropGivesImage(DragStart start, bool image_readable_by_source);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DROPPED_IMAGE_H_
