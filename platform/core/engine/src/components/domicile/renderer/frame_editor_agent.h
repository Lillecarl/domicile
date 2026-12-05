// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_RENDERER_FRAME_EDITOR_AGENT_H_
#define COMPONENTS_DOMICILE_RENDERER_FRAME_EDITOR_AGENT_H_

#include <string>

#include "base/memory/weak_ptr.h"
#include "components/domicile/mojom/frame_editor.mojom.h"
#include "content/public/renderer/render_frame_observer.h"
#include "mojo/public/cpp/bindings/associated_receiver_set.h"

namespace domicile {

// A frame's edits, in the renderer: the Edit menu's commands and replacing
// a word, done at the frame's selection whether or not it has focus, as
// mojom::FrameEditor says. Every frame has one.
class FrameEditorAgent final : public content::RenderFrameObserver,
                               public mojom::FrameEditor {
 public:
  // Gives `frame` one. The frame owns it.
  static void Attach(content::RenderFrame* frame);

  FrameEditorAgent(const FrameEditorAgent&) = delete;
  FrameEditorAgent& operator=(const FrameEditorAgent&) = delete;
  ~FrameEditorAgent() override;

  // content::RenderFrameObserver:
  void OnDestruct() override;

  // mojom::FrameEditor:
  void Edit(mojom::FrameEdit edit) override;
  void Replace(const std::string& text) override;
  void ReplaceMisspelling(const std::string& word) override;

 private:
  explicit FrameEditorAgent(content::RenderFrame* frame);

  void Bind(mojo::PendingAssociatedReceiver<mojom::FrameEditor> receiver);

  // Each edit the browser asks for gets a fresh pipe, so several can be
  // bound at once.
  mojo::AssociatedReceiverSet<mojom::FrameEditor> receivers_;
  base::WeakPtrFactory<FrameEditorAgent> weak_factory_{this};
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_RENDERER_FRAME_EDITOR_AGENT_H_
