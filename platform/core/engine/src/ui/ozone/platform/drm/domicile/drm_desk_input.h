// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef UI_OZONE_PLATFORM_DRM_DOMICILE_DRM_DESK_INPUT_H_
#define UI_OZONE_PLATFORM_DRM_DOMICILE_DRM_DESK_INPUT_H_

#include "base/functional/function_ref.h"
#include "ui/ozone/public/ozone_platform.h"

namespace gfx {
class Vector2dF;
}  // namespace gfx

namespace ui {

class CursorDelegateEvdev;
struct MouseMoveEventParams;
class SystemInputInjector;

// Sends emulated input (EIS) through `injector`, the evdev pipeline's own, so
// the desk hears it as it hears a real pointer and keyboard: the shell sees it
// first, and its lock screen takes it. See
// docs/architecture/A-HEADLESS-DESKTOP.md in the Domicile repository.
//
// - A pointer point is in desk pixels, as `DrmCursor` takes a screen point.
// - One wheel detent is 15 pixels, as on a headless desk.
// - A button or key with no evdev meaning is dropped.
// - No key repeats: a held key is pressed once, as on a headless desk.
// - A motion goes to `MoveDeskPointerBy` instead: the injector moves only to a
//   point.
void InjectDeskInput(SystemInputInjector& injector,
                     const DomicileDeskInput& input);

// Moves the desk's pointer by `delta` desk pixels from wherever it is, as a
// mouse's own motion does: across monitors, held by a confinement, turned
// with a monitor stood on its side. `dispatch` takes the move, as evdev's
// dispatcher takes a mouse's. A motion a lent pointer (a touchpad the shell
// draws) makes is one more mouse's, so it starts where the user's own left
// the pointer.
void MoveDeskPointerBy(
    CursorDelegateEvdev& cursor,
    base::FunctionRef<void(const MouseMoveEventParams&)> dispatch,
    const gfx::Vector2dF& delta);

}  // namespace ui

#endif  // UI_OZONE_PLATFORM_DRM_DOMICILE_DRM_DESK_INPUT_H_
