// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef UI_VIEWS_WIDGET_DESKTOP_AURA_DOMICILE_DESK_DRAG_H_
#define UI_VIEWS_WIDGET_DESKTOP_AURA_DOMICILE_DESK_DRAG_H_

#include <memory>
#include <optional>

#include "base/functional/callback.h"
#include "base/memory/raw_ref.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "ui/base/dragdrop/mojom/drag_drop_types.mojom.h"
#include "ui/base/dragdrop/os_exchange_data.h"
#include "ui/events/pointer_details.h"
#include "ui/gfx/geometry/point_f.h"

namespace ui {
class Event;
class WmDropHandler;
}

namespace views {

// What one of the desk's events does to a drag.
enum class DeskDragStep { kNone, kMove, kRelease, kCancel };

// `finger` is the touch that carries the drag, or nothing for a drag with the
// left mouse button. Other pointers and buttons do nothing to it. Escape
// cancels either.
DeskDragStep DeskDragStepFor(const ui::Event& event,
                             std::optional<ui::PointerId> finger);

// One drag on the desk, told where the pointer goes and handing each step to
// `target`, the desk window's drop handler. See `DeskDragHandler`, which feeds
// it the desk's events.
//
// - The first move enters `target` and hands it a copy of the data.
// - While the pointer is still, `target` hears the last move again every
//   `kRepeat`, as from X11. A page needs it: the move that enters an element
//   sends it only `dragenter`, and one that answers `dragover` alone takes
//   nothing until the next. Its answer also arrives late, for the move after.
// - A release drops on `target` if it took an operation, and leaves it if not.
//   It asks once more first, for an answer that arrived since the last move.
// - A cancel leaves `target`. Canceling an ended drag does nothing:
//   `DesktopDragDropClientOzone` cancels after a drop nobody performed.
class DeskDrag {
 public:
  // Short enough that a drop right after the pointer stops is not lost.
  static constexpr base::TimeDelta kRepeat = base::Milliseconds(50);

  // `operations` is the source's `ui::DragDropTypes` bitmask.
  DeskDrag(ui::WmDropHandler& target,
           const ui::OSExchangeData& data,
           int operations);

  DeskDrag(const DeskDrag&) = delete;
  DeskDrag& operator=(const DeskDrag&) = delete;

  ~DeskDrag();

  // The pointer is at `at`, in the desk window's root DIPs. `modifiers` are
  // `ui::EventFlags`.
  void Move(const gfx::PointF& at, int modifiers);

  // The button or finger came up. Returns the operation the drop took.
  ui::mojom::DragOperation Release(int modifiers);

  void Cancel();

  // Runs `repeated` each time a still pointer's move was told again, when
  // `operation()` may have changed.
  void OnRepeated(base::RepeatingClosure repeated);

  // What the target last said it would take.
  ui::mojom::DragOperation operation() const { return operation_; }

  bool ended() const { return ended_; }

 private:
  // Tells `target_` the pointer is at `last_at_` and takes its answer. Runs
  // event handlers, which can end the drag or destroy this: false if they did.
  bool Tell();
  void Repeat();

  const raw_ref<ui::WmDropHandler> target_;
  std::unique_ptr<ui::OSExchangeData> data_;
  const int operations_;
  bool entered_ = false;
  bool ended_ = false;
  ui::mojom::DragOperation operation_ = ui::mojom::DragOperation::kNone;
  gfx::PointF last_at_;
  int last_modifiers_ = 0;
  base::RepeatingClosure repeated_;
  base::RepeatingTimer still_;

  base::WeakPtrFactory<DeskDrag> weak_factory_{this};
};

}  // namespace views

#endif  // UI_VIEWS_WIDGET_DESKTOP_AURA_DOMICILE_DESK_DRAG_H_
