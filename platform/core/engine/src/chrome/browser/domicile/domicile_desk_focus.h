// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CHROME_BROWSER_DOMICILE_DOMICILE_DESK_FOCUS_H_
#define CHROME_BROWSER_DOMICILE_DOMICILE_DESK_FOCUS_H_

namespace content {
class WebContents;
}  // namespace content

namespace domicile {

// Makes `contents`, a shell page, the owner of its own focus and that of every
// `<webview>` in it: a press moves the focus in input order, and a key waits
// for a press still being targeted. Once per page; later calls do nothing.
// See components/domicile/browser/desk_focus.h.
void OwnShellPageFocus(content::WebContents* contents);

}  // namespace domicile

#endif  // CHROME_BROWSER_DOMICILE_DOMICILE_DESK_FOCUS_H_
