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
// for a press still settling. A press on the shell settles by what the shell's
// document answers on its ack. Once per page; later calls do nothing. See
// components/domicile/browser/desk_focus.h.
void OwnShellPageFocus(content::WebContents* contents);

// Has the control channel tell each shell page's owner when the desk locks or
// opens. At a locked desk the owner focuses its shell page at once and no
// press gives a browser window's page the keys: on this desk the engine is
// where keys come from, so the compositor's lock does not stop them reaching a
// page. Once, from StartDesk, before a shell can bind a channel.
void StartDeskFocus();

// Every screen sleeps, and the shell page `contents` is hidden. Call before
// WasHidden(). It only logs where the focus is.
void ShellPageHiding(content::WebContents* contents);

// A screen lit again and `contents` was shown. The displays going dark took
// aura's focus off its view, and keys reached nothing until a press: this
// gives the view the focus again when no window has it. Call after
// WasShown().
void ShellPageShown(content::WebContents* contents);

}  // namespace domicile

#endif  // CHROME_BROWSER_DOMICILE_DOMICILE_DESK_FOCUS_H_
