// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/agent_clipboards.h"

#include "ui/base/clipboard/clipboard.h"
#include "ui/base/clipboard/clipboard_buffer.h"
#include "ui/base/clipboard/clipboard_non_backed.h"

namespace domicile {

AgentClipboards::AgentClipboards() = default;

AgentClipboards::~AgentClipboards() = default;

ui::Clipboard* AgentClipboards::For(const std::string& seat) {
  std::unique_ptr<ui::Clipboard>& clipboard = clipboards_[seat];
  if (!clipboard) {
    clipboard = ui::ClipboardNonBacked::CreateDomicileSeparate();
  }
  return clipboard.get();
}

ui::Clipboard* AgentClipboards::ForPage(
    const std::optional<std::string>& seat) {
  if (!seat.has_value()) {
    return nullptr;
  }
  auto found = clipboards_.find(*seat);
  if (found != clipboards_.end()) {
    return found->second.get();
  }
  if (!ended_) {
    ended_ = ui::ClipboardNonBacked::CreateDomicileSeparate();
  }
  for (const ui::ClipboardBuffer buffer :
       {ui::ClipboardBuffer::kCopyPaste, ui::ClipboardBuffer::kSelection}) {
    if (ui::Clipboard::IsSupportedClipboardBuffer(buffer)) {
      ended_->Clear(buffer);
    }
  }
  return ended_.get();
}

void AgentClipboards::Gone(const std::string& seat) {
  clipboards_.erase(seat);
}

}  // namespace domicile
