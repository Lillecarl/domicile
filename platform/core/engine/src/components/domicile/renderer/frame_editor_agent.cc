// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/renderer/frame_editor_agent.h"

#include <utility>

#include "base/functional/bind.h"
#include "base/notreached.h"
#include "content/public/renderer/render_frame.h"
#include "third_party/blink/public/common/associated_interfaces/associated_interface_registry.h"
#include "third_party/blink/public/mojom/selection_menu/selection_menu_behavior.mojom-shared.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/web/web_input_method_controller.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/public/web/web_local_frame_client.h"
#include "third_party/blink/public/web/web_range.h"

namespace domicile {

namespace {

// Blink's name for `edit`'s command, as WebFrameWidgetImpl runs it for
// WebContents' own edits. Not for the two it does another way.
const char* CommandOf(mojom::FrameEdit edit) {
  switch (edit) {
    case mojom::FrameEdit::kUndo:
      return "Undo";
    case mojom::FrameEdit::kRedo:
      return "Redo";
    case mojom::FrameEdit::kCut:
      return "Cut";
    case mojom::FrameEdit::kCopy:
      return "Copy";
    case mojom::FrameEdit::kPaste:
      return "Paste";
    case mojom::FrameEdit::kPasteAndMatchStyle:
      return "PasteAndMatchStyle";
    case mojom::FrameEdit::kDelete:
      return "Delete";
    case mojom::FrameEdit::kSelectAll:
      return "SelectAll";
    case mojom::FrameEdit::kUnselect:
    case mojom::FrameEdit::kCenterSelection:
      NOTREACHED();
  }
}

}  // namespace

// static
void FrameEditorAgent::Attach(content::RenderFrame* frame) {
  new FrameEditorAgent(frame);
}

FrameEditorAgent::FrameEditorAgent(content::RenderFrame* frame)
    : content::RenderFrameObserver(frame) {
  frame->GetAssociatedInterfaceRegistry()->AddInterface<mojom::FrameEditor>(
      base::BindRepeating(&FrameEditorAgent::Bind, weak_factory_.GetWeakPtr()));
}

FrameEditorAgent::~FrameEditorAgent() = default;

void FrameEditorAgent::Bind(
    mojo::PendingAssociatedReceiver<mojom::FrameEditor> receiver) {
  receivers_.Add(this, std::move(receiver));
}

void FrameEditorAgent::OnDestruct() {
  delete this;
}

// Each as WebFrameWidgetImpl does it, at this frame rather than the focused
// one.
void FrameEditorAgent::Edit(mojom::FrameEdit edit) {
  blink::WebLocalFrame& frame = *render_frame()->GetWebFrame();
  switch (edit) {
    case mojom::FrameEdit::kUnselect: {
      // WebFrameWidgetImpl::CollapseSelection: the caret at the selection's
      // end.
      const blink::WebRange range =
          frame.GetInputMethodController()->GetSelectionOffsets();
      if (!range.IsNull()) {
        frame.SelectRange(blink::WebRange(range.EndOffset(), 0),
                          blink::WebLocalFrame::kHideSelectionHandle,
                          blink::mojom::SelectionMenuBehavior::kHide,
                          blink::WebLocalFrame::kSelectionDoNotSetFocus);
      }
      return;
    }
    case mojom::FrameEdit::kCenterSelection:
      frame.CenterSelection();
      return;
    case mojom::FrameEdit::kUndo:
    case mojom::FrameEdit::kRedo:
    case mojom::FrameEdit::kCut:
    case mojom::FrameEdit::kCopy:
    case mojom::FrameEdit::kPaste:
    case mojom::FrameEdit::kPasteAndMatchStyle:
    case mojom::FrameEdit::kDelete:
    case mojom::FrameEdit::kSelectAll:
      frame.ExecuteCommand(blink::WebString::FromLatin1(CommandOf(edit)));
      return;
  }
}

void FrameEditorAgent::Replace(const std::string& text) {
  blink::WebLocalFrame& frame = *render_frame()->GetWebFrame();
  // As WebFrameWidgetImpl::Replace: the word at the caret when nothing is
  // selected, and the browser told of the new selection. Blink's SelectWord
  // command, as SelectAroundCaret isn't on the public WebLocalFrame.
  if (!frame.HasSelection()) {
    frame.ExecuteCommand(blink::WebString::FromLatin1("SelectWord"));
  }
  frame.ReplaceSelection(blink::WebString::FromUtf8(text));
  frame.Client()->SyncSelectionIfRequired(blink::SyncCondition::kNotForced);
}

void FrameEditorAgent::ReplaceMisspelling(const std::string& word) {
  blink::WebLocalFrame& frame = *render_frame()->GetWebFrame();
  // As WebFrameWidgetImpl::ReplaceMisspelling: the selection is the word,
  // which the context menu over it selected.
  if (frame.HasSelection()) {
    frame.ReplaceMisspelledRange(blink::WebString::FromUtf8(word));
  }
}

}  // namespace domicile
