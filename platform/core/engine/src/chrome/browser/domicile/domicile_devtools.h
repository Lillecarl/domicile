// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CHROME_BROWSER_DOMICILE_DOMICILE_DEVTOOLS_H_
#define CHROME_BROWSER_DOMICILE_DOMICILE_DEVTOOLS_H_

#include <optional>
#include <string>

#include "components/domicile/browser/command_protocol.h"
#include "ui/gfx/geometry/point.h"

namespace content {
class RenderFrameHost;
class WebContents;
}  // namespace content

namespace domicile {

// DevTools for a page in a <webview>, or the shell's page, shown in a desk
// browser window.
//
// Chrome's DevToolsWindow opens its own Browser, which no CRTC shows on a tty.
// Instead:
// - The page's guest opens a browser window at DevTools' address
//   (WebViewGuest::RequestWindow). DevToolsUI gives it unattached
//   DevToolsUIBindings.
// - This attaches those bindings to the oldest page waiting, with a delegate
//   that focuses or closes the window and turns on DevTools' HTML context
//   menu, since the engine has no native menus.

// Open DevTools on `frame`'s page (a <webview> guest), inspecting the element
// at `root_point` (root view coordinates) when given. If DevTools is already
// open for the page, asks the shell to focus it. WebViewGuest's
// InspectCallback, set in StartDesk.
void OpenDevTools(content::RenderFrameHost& frame,
                  std::optional<gfx::Point> root_point);

// Carries out the command protocol's `open_devtools`, for `domicile
// devtools`: opens DevTools on browser window `window`'s page, or the shell's
// page for "shell", in a browser window of its own, or focuses the one open
// for it.
void OpenDevToolsOn(const std::string& window, DevToolsOpened opened);

// Whether `page` is a DevTools front end. Agents never drive one: it runs
// script in the page it inspects.
bool ShowsDevTools(content::WebContents& page);

// Attach DevTools in `guest` when it loads the front end while a page is
// waiting. Run on every browser window guest.
void WatchForDevTools(content::WebContents& guest);

}  // namespace domicile

#endif  // CHROME_BROWSER_DOMICILE_DOMICILE_DEVTOOLS_H_
