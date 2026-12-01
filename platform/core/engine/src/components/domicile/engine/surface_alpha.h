// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_ENGINE_SURFACE_ALPHA_H_
#define COMPONENTS_DOMICILE_ENGINE_SURFACE_ALPHA_H_

#include <cstdint>

namespace domicile {

// Whether the `fourcc` pixel format has an alpha channel.
//
// Buffers with alpha are blended over the page; others are drawn opaque so viz
// can skip drawing what they cover.
bool FourccHasAlpha(uint32_t fourcc);

// Whether a frame is drawn opaque: its buffer has no alpha, or its client
// declared the whole window opaque (`domicile_surface_set_opaque`).
bool DrawnOpaque(bool has_alpha, bool declared_opaque);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_ENGINE_SURFACE_ALPHA_H_
