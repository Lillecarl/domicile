// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/views/widget/desktop_aura/domicile/desk_drag.h"

#include <utility>

#include "base/check.h"
#include "base/location.h"
#include "ui/base/dragdrop/drag_drop_types.h"
#include "ui/events/event.h"
#include "ui/events/event_constants.h"
#include "ui/events/keycodes/keyboard_codes.h"
#include "ui/platform_window/wm/wm_drop_handler.h"

namespace views {

DeskDragStep DeskDragStepFor(const ui::Event& event,
                             std::optional<ui::PointerId> finger) {
  if (event.type() == ui::EventType::kKeyPressed) {
    return event.AsKeyEvent()->key_code() == ui::VKEY_ESCAPE
               ? DeskDragStep::kCancel
               : DeskDragStep::kNone;
  }
  if (finger) {
    if (!event.IsTouchEvent() ||
        event.AsTouchEvent()->pointer_details().id != *finger) {
      return DeskDragStep::kNone;
    }
    switch (event.type()) {
      case ui::EventType::kTouchMoved:
        return DeskDragStep::kMove;
      case ui::EventType::kTouchReleased:
        return DeskDragStep::kRelease;
      case ui::EventType::kTouchCancelled:
        return DeskDragStep::kCancel;
      default:
        return DeskDragStep::kNone;
    }
  }
  switch (event.type()) {
    case ui::EventType::kMouseMoved:
    case ui::EventType::kMouseDragged:
      return DeskDragStep::kMove;
    case ui::EventType::kMouseReleased:
      return event.AsMouseEvent()->changed_button_flags() &
                     ui::EF_LEFT_MOUSE_BUTTON
                 ? DeskDragStep::kRelease
                 : DeskDragStep::kNone;
    default:
      return DeskDragStep::kNone;
  }
}

DeskDrag::DeskDrag(ui::WmDropHandler& target,
                   const ui::OSExchangeData& data,
                   int operations)
    : target_(target),
      data_(std::make_unique<ui::OSExchangeData>(data.provider().Clone())),
      operations_(operations) {}

DeskDrag::~DeskDrag() = default;

void DeskDrag::Move(const gfx::PointF& at, int modifiers) {
  CHECK(!ended_);
  last_at_ = at;
  last_modifiers_ = modifiers;
  if (!entered_) {
    entered_ = true;
    base::WeakPtr<DeskDrag> alive = weak_factory_.GetWeakPtr();
    target_->OnDragEnter(at, operations_, modifiers);
    target_->OnDragDataAvailable(std::move(data_));
    if (!alive || ended_) {
      return;
    }
  }
  still_.Start(FROM_HERE, kRepeat, this, &DeskDrag::Repeat);
  Tell();
}

ui::mojom::DragOperation DeskDrag::Release(int modifiers) {
  CHECK(!ended_);
  still_.Stop();
  if (!entered_) {
    ended_ = true;
    return ui::mojom::DragOperation::kNone;
  }
  last_modifiers_ = modifiers;
  if (!Tell()) {
    return ui::mojom::DragOperation::kNone;
  }
  ended_ = true;
  // The target can destroy this as it drops.
  const ui::mojom::DragOperation operation = operation_;
  if (operation == ui::mojom::DragOperation::kNone) {
    target_->OnDragLeave();
  } else {
    target_->OnDragDrop(modifiers);
  }
  return operation;
}

void DeskDrag::Cancel() {
  if (ended_) {
    return;
  }
  ended_ = true;
  still_.Stop();
  operation_ = ui::mojom::DragOperation::kNone;
  if (entered_) {
    target_->OnDragLeave();
  }
}

void DeskDrag::OnRepeated(base::RepeatingClosure repeated) {
  repeated_ = std::move(repeated);
}

bool DeskDrag::Tell() {
  base::WeakPtr<DeskDrag> alive = weak_factory_.GetWeakPtr();
  const int answer =
      target_->OnDragMotion(last_at_, operations_, last_modifiers_);
  if (!alive || ended_) {
    return false;
  }
  operation_ = ui::PreferredDragOperation(answer);
  return true;
}

void DeskDrag::Repeat() {
  if (Tell() && repeated_) {
    repeated_.Run();
  }
}

}  // namespace views
