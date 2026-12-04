// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef CHROME_BROWSER_DOMICILE_DOMICILE_DESK_FOCUS_H_
#define CHROME_BROWSER_DOMICILE_DOMICILE_DESK_FOCUS_H_

#include "components/domicile/mojom/shell_focus.mojom.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"

namespace content {
class RenderFrameHost;
class WebContents;
}  // namespace content

namespace domicile {

// Makes `contents`, a shell page, the owner of its own focus and that of every
// `<webview>` in it: a press moves the focus in input order, and a key waits
// for a press still being targeted. Once per page; later calls do nothing.
// See components/domicile/browser/desk_focus.h.
void OwnShellPageFocus(content::WebContents* contents);

// Hands the regions where a press on the shell takes the focus, which
// `frame`'s document publishes, to its page's owner, owning the page's focus
// first if nothing does. `frame` must hold the shell's document: the caller
// checks its origin. A later binding replaces this one.
void BindShellFocus(content::RenderFrameHost* frame,
                    mojo::PendingReceiver<mojom::ShellFocus> receiver);

}  // namespace domicile

#endif  // CHROME_BROWSER_DOMICILE_DOMICILE_DESK_FOCUS_H_
