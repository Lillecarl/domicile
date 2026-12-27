// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/views/widget/desktop_aura/domicile/desk_drag.h"

#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/callback.h"
#include "base/strings/utf_string_conversions.h"
#include "base/test/bind.h"
#include "base/test/task_environment.h"
#include "base/time/time.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/base/dragdrop/drag_drop_types.h"
#include "ui/base/dragdrop/os_exchange_data.h"
#include "ui/events/event.h"
#include "ui/events/event_constants.h"
#include "ui/events/keycodes/keyboard_codes.h"
#include "ui/events/types/event_type.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/platform_window/wm/wm_drop_handler.h"

namespace views {
namespace {

using ui::mojom::DragOperation;

constexpr int kCopyOrMove =
    ui::DragDropTypes::DRAG_COPY | ui::DragDropTypes::DRAG_MOVE;

// Records each call as a line, and answers motion with `answer`.
class RecordingTarget : public ui::WmDropHandler {
 public:
  void OnDragEnter(const gfx::PointF& point,
                   int operations,
                   int modifiers) override {
    calls.push_back("enter " + point.ToString());
  }
  void OnDragDataAvailable(std::unique_ptr<ui::OSExchangeData> data) override {
    std::optional<std::u16string> text = data->GetString();
    calls.push_back("data " +
                    (text.has_value() ? std::string(text->begin(), text->end())
                                      : std::string("none")));
  }
  int OnDragMotion(const gfx::PointF& point,
                   int operations,
                   int modifiers) override {
    calls.push_back("motion " + point.ToString());
    last_modifiers = modifiers;
    if (on_motion) {
      std::move(on_motion).Run();
    }
    return answer;
  }
  void OnDragDrop(int modifiers) override { calls.push_back("drop"); }
  void OnDragLeave() override { calls.push_back("leave"); }

  int answer = ui::DragDropTypes::DRAG_COPY;
  int last_modifiers = 0;
  // Runs in the next motion.
  base::OnceClosure on_motion;
  std::vector<std::string> calls;
};

class DeskDragTest : public testing::Test {
 protected:
  base::test::TaskEnvironment environment_{
      base::test::TaskEnvironment::TimeSource::MOCK_TIME};
};

std::unique_ptr<ui::OSExchangeData> Text(const char* text) {
  auto data = std::make_unique<ui::OSExchangeData>();
  data->SetString(base::ASCIIToUTF16(text));
  return data;
}

constexpr ui::PointerId kFinger = 1;
constexpr ui::PointerId kOtherFinger = 2;

ui::TouchEvent Touch(ui::EventType type, ui::PointerId id) {
  return ui::TouchEvent(type, gfx::PointF(), gfx::PointF(), base::TimeTicks(),
                        ui::PointerDetails(ui::EventPointerType::kTouch, id));
}

ui::MouseEvent Mouse(ui::EventType type, int changed_button) {
  return ui::MouseEvent(type, gfx::PointF(), gfx::PointF(), base::TimeTicks(),
                        ui::EF_LEFT_MOUSE_BUTTON | changed_button,
                        changed_button);
}

TEST_F(DeskDragTest, OnlyTheFingerThatStartedATouchDragMovesOrEndsIt) {
  using enum ui::EventType;
  EXPECT_EQ(DeskDragStepFor(Touch(kTouchMoved, kFinger), kFinger),
            DeskDragStep::kMove);
  EXPECT_EQ(DeskDragStepFor(Touch(kTouchReleased, kFinger), kFinger),
            DeskDragStep::kRelease);
  EXPECT_EQ(DeskDragStepFor(Touch(kTouchCancelled, kFinger), kFinger),
            DeskDragStep::kCancel);
  for (const ui::EventType type :
       {kTouchPressed, kTouchMoved, kTouchReleased, kTouchCancelled}) {
    EXPECT_EQ(DeskDragStepFor(Touch(type, kOtherFinger), kFinger),
              DeskDragStep::kNone);
  }
  EXPECT_EQ(DeskDragStepFor(Mouse(kMouseMoved, 0), kFinger),
            DeskDragStep::kNone);
  EXPECT_EQ(
      DeskDragStepFor(Mouse(kMouseReleased, ui::EF_LEFT_MOUSE_BUTTON), kFinger),
      DeskDragStep::kNone);
}

TEST_F(DeskDragTest, OnlyTheLeftButtonEndsAMouseDrag) {
  using enum ui::EventType;
  EXPECT_EQ(DeskDragStepFor(Mouse(kMouseDragged, 0), std::nullopt),
            DeskDragStep::kMove);
  EXPECT_EQ(DeskDragStepFor(Mouse(kMouseReleased, ui::EF_RIGHT_MOUSE_BUTTON),
                            std::nullopt),
            DeskDragStep::kNone);
  EXPECT_EQ(DeskDragStepFor(Mouse(kMouseReleased, ui::EF_LEFT_MOUSE_BUTTON),
                            std::nullopt),
            DeskDragStep::kRelease);
  for (const ui::EventType type :
       {kTouchPressed, kTouchMoved, kTouchReleased, kTouchCancelled}) {
    EXPECT_EQ(DeskDragStepFor(Touch(type, kFinger), std::nullopt),
              DeskDragStep::kNone);
  }
}

TEST_F(DeskDragTest, EscapeCancelsEitherDrag) {
  const ui::KeyEvent escape(ui::EventType::kKeyPressed, ui::VKEY_ESCAPE, 0);
  const ui::KeyEvent letter(ui::EventType::kKeyPressed, ui::VKEY_A, 0);
  for (const std::optional<ui::PointerId> finger :
       {std::optional<ui::PointerId>(), std::optional(kFinger)}) {
    EXPECT_EQ(DeskDragStepFor(escape, finger), DeskDragStep::kCancel);
    EXPECT_EQ(DeskDragStepFor(letter, finger), DeskDragStep::kNone);
  }
}

TEST_F(DeskDragTest, TheFirstMoveEntersWithTheData) {
  RecordingTarget target;
  DeskDrag drag(target, *Text("hello"), kCopyOrMove);
  drag.Move(gfx::PointF(1, 2), 0);
  drag.Move(gfx::PointF(3, 4), 0);
  EXPECT_EQ(target.calls,
            (std::vector<std::string>{"enter 1,2", "data hello",
                                      "motion 1,2", "motion 3,4"}));
}

TEST_F(DeskDragTest, AReleaseDropsWhatTheTargetTook) {
  RecordingTarget target;
  DeskDrag drag(target, *Text("hello"), kCopyOrMove);
  drag.Move(gfx::PointF(1, 2), 0);
  EXPECT_EQ(drag.Release(0), DragOperation::kCopy);
  EXPECT_EQ(target.calls.back(), "drop");
  EXPECT_TRUE(drag.ended());
}

TEST_F(DeskDragTest, AReleaseOnATargetThatTookNothingLeavesIt) {
  RecordingTarget target;
  target.answer = ui::DragDropTypes::DRAG_NONE;
  DeskDrag drag(target, *Text("hello"), kCopyOrMove);
  drag.Move(gfx::PointF(1, 2), 0);
  EXPECT_EQ(drag.Release(0), DragOperation::kNone);
  EXPECT_EQ(target.calls.back(), "leave");
}

TEST_F(DeskDragTest, AReleaseBeforeAnyMoveTellsTheTargetNothing) {
  RecordingTarget target;
  DeskDrag drag(target, *Text("hello"), kCopyOrMove);
  EXPECT_EQ(drag.Release(0), DragOperation::kNone);
  EXPECT_TRUE(target.calls.empty());
}

TEST_F(DeskDragTest, ACancelLeavesOnceAndForgetsTheOperation) {
  RecordingTarget target;
  DeskDrag drag(target, *Text("hello"), kCopyOrMove);
  drag.Move(gfx::PointF(1, 2), 0);
  drag.Cancel();
  drag.Cancel();
  EXPECT_EQ(drag.operation(), DragOperation::kNone);
  EXPECT_EQ(target.calls,
            (std::vector<std::string>{"enter 1,2", "data hello",
                                      "motion 1,2", "leave"}));
}

TEST_F(DeskDragTest, ACancelAfterADropChangesNothing) {
  RecordingTarget target;
  DeskDrag drag(target, *Text("hello"), kCopyOrMove);
  drag.Move(gfx::PointF(1, 2), 0);
  drag.Release(0);
  drag.Cancel();
  EXPECT_EQ(target.calls.back(), "drop");
}

// A page that accepts in `dragover` hears it only from a second move on the
// same element, and its answer arrives after that.
TEST_F(DeskDragTest, AStillPointerIsToldAgain) {
  RecordingTarget target;
  DeskDrag drag(target, *Text("hello"), kCopyOrMove);
  drag.Move(gfx::PointF(1, 2), ui::EF_CONTROL_DOWN);
  target.calls.clear();
  target.last_modifiers = 0;
  environment_.FastForwardBy(2 * DeskDrag::kRepeat);
  EXPECT_EQ(target.calls,
            (std::vector<std::string>{"motion 1,2", "motion 1,2"}));
  EXPECT_EQ(target.last_modifiers, ui::EF_CONTROL_DOWN);
}

TEST_F(DeskDragTest, AnAnswerThatComesWhileThePointerIsStillIsShown) {
  RecordingTarget target;
  target.answer = ui::DragDropTypes::DRAG_NONE;
  DeskDrag drag(target, *Text("hello"), kCopyOrMove);
  std::vector<DragOperation> shown;
  drag.OnRepeated(
      base::BindLambdaForTesting([&] { shown.push_back(drag.operation()); }));
  drag.Move(gfx::PointF(1, 2), 0);
  environment_.FastForwardBy(DeskDrag::kRepeat);
  target.answer = ui::DragDropTypes::DRAG_COPY;
  environment_.FastForwardBy(DeskDrag::kRepeat);
  EXPECT_EQ(shown, (std::vector<DragOperation>{DragOperation::kNone,
                                               DragOperation::kCopy}));
}

TEST_F(DeskDragTest, AReleaseTakesAnAnswerThatCameSinceTheLastMove) {
  RecordingTarget target;
  target.answer = ui::DragDropTypes::DRAG_NONE;
  DeskDrag drag(target, *Text("hello"), kCopyOrMove);
  drag.Move(gfx::PointF(1, 2), 0);
  target.answer = ui::DragDropTypes::DRAG_COPY;
  EXPECT_EQ(drag.Release(0), DragOperation::kCopy);
  EXPECT_EQ(target.calls.back(), "drop");
}

TEST_F(DeskDragTest, OnlyADragThatEnteredAndHasNotEndedIsToldAgain) {
  RecordingTarget target;
  DeskDrag unmoved(target, *Text("hello"), kCopyOrMove);
  DeskDrag released(target, *Text("hello"), kCopyOrMove);
  released.Move(gfx::PointF(1, 2), 0);
  released.Release(0);
  DeskDrag canceled(target, *Text("hello"), kCopyOrMove);
  canceled.Move(gfx::PointF(1, 2), 0);
  canceled.Cancel();
  target.calls.clear();
  environment_.FastForwardBy(10 * DeskDrag::kRepeat);
  EXPECT_TRUE(target.calls.empty());
}

TEST_F(DeskDragTest, ATargetCanCancelTheDragAsItIsReleased) {
  RecordingTarget target;
  DeskDrag drag(target, *Text("hello"), kCopyOrMove);
  drag.Move(gfx::PointF(1, 2), 0);
  target.on_motion = base::BindLambdaForTesting([&] { drag.Cancel(); });
  EXPECT_EQ(drag.Release(0), DragOperation::kNone);
  EXPECT_EQ(target.calls.back(), "leave");
}

TEST_F(DeskDragTest, ATargetCanDestroyTheDragAsItIsToldAgain) {
  RecordingTarget target;
  auto drag = std::make_unique<DeskDrag>(target, *Text("hello"), kCopyOrMove);
  drag->Move(gfx::PointF(1, 2), 0);
  target.on_motion = base::BindLambdaForTesting([&] { drag.reset(); });
  target.calls.clear();
  environment_.FastForwardBy(2 * DeskDrag::kRepeat);
  EXPECT_EQ(target.calls, (std::vector<std::string>{"motion 1,2"}));
}

}  // namespace
}  // namespace views
