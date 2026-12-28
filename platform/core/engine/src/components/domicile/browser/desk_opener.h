// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DESK_OPENER_H_
#define COMPONENTS_DOMICILE_BROWSER_DESK_OPENER_H_

#include <memory>

class GURL;

namespace content {
class BrowserContext;
class WebContents;
}  // namespace content

namespace gfx {
class Size;
}  // namespace gfx

namespace domicile {

// The desk's browser windows, for Chrome's own code that would make a window
// of Chrome's, which the shell does not draw. An interface because that code
// is under //chrome/browser/domicile, which implements it.
class DeskOpener {
 public:
  virtual ~DeskOpener() = default;

  // Makes the page of a sign-in in the browser profile of `context`, in no
  // window until ShowSignIn. Its owner loads it, and drops it to give up.
  // Null while there is no shell.
  virtual std::unique_ptr<content::WebContents> MakeSignIn(
      content::BrowserContext& context) = 0;

  // Shows `page`, MakeSignIn's, in a window of `size`, empty for a sign-in's
  // usual one, where the user sees its address. It is a tab from then on, for
  // password managers. The desk owns it; closing the window destroys it.
  virtual void ShowSignIn(std::unique_ptr<content::WebContents> page,
                          const GURL& url,
                          const gfx::Size& size) = 0;

  // Closes the window ShowSignIn gave `page`, if one is open.
  virtual void CloseSignIn(content::WebContents& page) = 0;

  // The desk's, or null in a process that has none, as a unit test's.
  static DeskOpener* Get();
  // Never called with null.
  static void Set(DeskOpener* opener);
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DESK_OPENER_H_
