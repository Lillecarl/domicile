// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_FRAME_EDITS_H_
#define COMPONENTS_DOMICILE_BROWSER_FRAME_EDITS_H_

#include <string>

#include "components/domicile/mojom/frame_editor.mojom.h"

namespace content {
class RenderFrameHost;
}

namespace domicile {

// Edits done at one frame's selection, whether or not it has focus, rather
// than at WebContents' focused frame. An edit chosen from a menu the shell
// draws comes while that menu has focus, when WebContents has no focused
// frame and its own edits do nothing. See mojom::FrameEditor and
// components/domicile/renderer/frame_editor_agent.h.

// One of the Edit menu's commands, in `frame`.
void EditFrame(content::RenderFrameHost& frame, mojom::FrameEdit edit);

// Replaces the selection in `frame`, or the word at its caret, with `text`.
void ReplaceInFrame(content::RenderFrameHost& frame, const std::string& text);

// Replaces the misspelled word at `frame`'s selection with `word`.
void ReplaceMisspellingInFrame(content::RenderFrameHost& frame,
                               const std::string& word);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_FRAME_EDITS_H_
