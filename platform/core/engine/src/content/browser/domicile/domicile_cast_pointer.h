// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CONTENT_BROWSER_DOMICILE_DOMICILE_CAST_POINTER_H_
#define CONTENT_BROWSER_DOMICILE_DOMICILE_CAST_POINTER_H_

#include <memory>

#include "base/functional/callback_forward.h"
#include "components/domicile/browser/cast_pointer.h"

namespace aura {
class Window;
}  // namespace aura

namespace content {

// The desk's pointer, for a capture of `root`, one monitor's root window.
// `nullptr` when `root` shows no part of the desk page. Calls `changed` as
// `domicile::CastPointer` does.
std::unique_ptr<domicile::CastPointer> DomicileCastPointerOn(
    aura::Window* root,
    base::RepeatingClosure changed);

}  // namespace content

#endif  // CONTENT_BROWSER_DOMICILE_DOMICILE_CAST_POINTER_H_
