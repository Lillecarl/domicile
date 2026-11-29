// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/frame_edits.h"

#include "content/public/browser/render_frame_host.h"
#include "mojo/public/cpp/bindings/associated_remote.h"
#include "third_party/blink/public/common/associated_interfaces/associated_interface_provider.h"

namespace domicile {

namespace {

// `frame`'s editor. Associated with the frame's channel, so its edits keep
// their order with what else the browser sends the frame. Dropping it after
// a call still delivers the call.
mojo::AssociatedRemote<mojom::FrameEditor> EditorOf(
    content::RenderFrameHost& frame) {
  mojo::AssociatedRemote<mojom::FrameEditor> editor;
  frame.GetRemoteAssociatedInterfaces()->GetInterface(&editor);
  return editor;
}

}  // namespace

void EditFrame(content::RenderFrameHost& frame, mojom::FrameEdit edit) {
  EditorOf(frame)->Edit(edit);
}

void ReplaceInFrame(content::RenderFrameHost& frame, const std::string& text) {
  EditorOf(frame)->Replace(text);
}

void ReplaceMisspellingInFrame(content::RenderFrameHost& frame,
                               const std::string& word) {
  EditorOf(frame)->ReplaceMisspelling(word);
}

}  // namespace domicile
