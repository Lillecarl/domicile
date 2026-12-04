// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_WINDOW_LEFT_PAGE_H_
#define COMPONENTS_DOMICILE_BROWSER_WINDOW_LEFT_PAGE_H_

#include <string>

#include "base/functional/callback.h"
#include "components/domicile/browser/shortcut_registry.h"

namespace domicile {

// How the frame sink broker in //content tells the desk's focus owner in
// //chrome that shell frame `page` shows `window` nowhere any more. //chrome
// sets it once with SetWindowLeftPageSink; a test sets one and gives it back
// with a null sink.
//
// On the UI thread, and run there directly rather than posted: the broker
// hears the page on the UI thread, and a posted hop would put this behind a
// focus request the page sent later. See
// chrome/browser/domicile/domicile_desk_focus.h.
using WindowLeftPageSink =
    base::RepeatingCallback<void(const Page& page, const std::string& window)>;
void SetWindowLeftPageSink(WindowLeftPageSink sink);

// Runs the sink, if one is set.
void WindowLeftPage(const Page& page, const std::string& window);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_WINDOW_LEFT_PAGE_H_
