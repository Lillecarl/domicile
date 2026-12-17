// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "ui/ozone/platform/drm/domicile/drm_desk_input.h"

#include <string>
#include <vector>

#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/events/event_constants.h"
#include "ui/events/keycodes/dom/dom_code.h"
#include "ui/events/keycodes/dom/keycode_converter.h"
#include "ui/events/ozone/evdev/cursor_delegate_evdev.h"
#include "ui/events/ozone/evdev/device_event_dispatcher_evdev.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/vector2d_f.h"
#include "ui/ozone/public/ozone_platform.h"
#include "ui/ozone/public/system_input_injector.h"

namespace ui {
namespace {

// Writes down each call, as one line.
class RecordingInjector : public SystemInputInjector {
 public:
  void SetDeviceId(int device_id) override {}
  void MoveCursorTo(const gfx::PointF& location) override {
    calls.push_back("move " + location.ToString());
  }
  void InjectMouseButton(EventFlags button, bool down) override {
    calls.push_back(base::StrCat(
        {"button ", base::NumberToString(button), down ? " down" : " up"}));
  }
  void InjectMouseWheel(int delta_x, int delta_y) override {
    calls.push_back(base::StrCat({"wheel ", base::NumberToString(delta_x), ",",
                                  base::NumberToString(delta_y)}));
  }
  void InjectKeyEvent(DomCode physical_key,
                      bool down,
                      bool suppress_auto_repeat) override {
    calls.push_back(base::StrCat(
        {"key ", KeycodeConverter::DomCodeToCodeString(physical_key),
         down ? " down" : " up", suppress_auto_repeat ? "" : " repeating"}));
  }

  std::vector<std::string> calls;
};

// A cursor that moves where it is told, and holds itself in `bounds`, as
// DrmCursor holds a confined one.
class HeldCursor : public CursorDelegateEvdev {
 public:
  explicit HeldCursor(gfx::PointF at) : at_(at) {}

  void MoveCursor(const gfx::Vector2dF& delta) override {
    at_ = Held(at_ + delta);
  }
  void MoveCursorTo(gfx::AcceleratedWidget widget,
                    const gfx::PointF& location) override {
    at_ = Held(location);
  }
  void MoveCursorTo(const gfx::PointF& location) override {
    at_ = Held(location);
  }
  gfx::PointF GetLocation() override { return at_; }
  bool IsCursorVisible() override { return true; }
  gfx::Rect GetCursorConfinedBounds() override { return bounds; }
  void InitializeOnEvdev() override {}

  gfx::Rect bounds{0, 0, 1920, 1080};

 private:
  gfx::PointF Held(gfx::PointF at) const {
    at.SetToMax(gfx::PointF(bounds.x(), bounds.y()));
    at.SetToMin(gfx::PointF(bounds.right() - 1, bounds.bottom() - 1));
    return at;
  }

  gfx::PointF at_;
};

using Kind = DomicileDeskInput::Kind;

TEST(DrmDeskInputTest, APointerMovesTheCursorToItsDeskPixel) {
  RecordingInjector injector;
  InjectDeskInput(injector, {.kind = Kind::kPointer, .x = 2100.5, .y = 40});

  EXPECT_EQ(injector.calls, std::vector<std::string>{"move 2100.5,40"});
}

TEST(DrmDeskInputTest, AButtonIsTheMouseButtonOfItsEvdevCode) {
  RecordingInjector injector;
  InjectDeskInput(injector,
                  {.kind = Kind::kButton, .code = 0x110, .pressed = true});
  InjectDeskInput(injector,
                  {.kind = Kind::kButton, .code = 0x111, .pressed = false});

  EXPECT_EQ(
      injector.calls,
      (std::vector<std::string>{
          "button " + base::NumberToString(EF_LEFT_MOUSE_BUTTON) + " down",
          "button " + base::NumberToString(EF_RIGHT_MOUSE_BUTTON) + " up"}));
}

TEST(DrmDeskInputTest, AButtonNoMouseHasIsDropped) {
  RecordingInjector injector;
  InjectDeskInput(injector,
                  {.kind = Kind::kButton, .code = 0x14a, .pressed = true});

  EXPECT_TRUE(injector.calls.empty());
}

TEST(DrmDeskInputTest, FifteenPixelsDownIsOneDetentDown) {
  RecordingInjector injector;
  InjectDeskInput(injector, {.kind = Kind::kScroll, .x = 0, .y = 15});

  EXPECT_EQ(injector.calls, std::vector<std::string>{"wheel 0,-120"});
}

TEST(DrmDeskInputTest, AKeyIsItsEvdevKeyAndNeverRepeats) {
  RecordingInjector injector;
  InjectDeskInput(injector, {.kind = Kind::kKey, .code = 30, .pressed = true});

  EXPECT_EQ(injector.calls, std::vector<std::string>{"key KeyA down"});
}

TEST(DrmDeskInputTest, AKeyWithNoEvdevMeaningIsDropped) {
  RecordingInjector injector;
  InjectDeskInput(injector,
                  {.kind = Kind::kKey, .code = 0xffff, .pressed = true});

  EXPECT_TRUE(injector.calls.empty());
}

TEST(DrmDeskInputTest, AMotionIsLeftToMoveDeskPointerBy) {
  RecordingInjector injector;
  InjectDeskInput(injector, {.kind = Kind::kMotion, .x = 5, .y = 5});

  EXPECT_TRUE(injector.calls.empty());
}

TEST(DrmDeskInputTest, AMotionMovesThePointerFromWhereItIs) {
  HeldCursor cursor(gfx::PointF(700, 300));
  std::vector<MouseMoveEventParams> moves;
  MoveDeskPointerBy(
      cursor, [&](const MouseMoveEventParams& move) { moves.push_back(move); },
      gfx::Vector2dF(25, -10));

  EXPECT_EQ(cursor.GetLocation(), gfx::PointF(725, 290));
  ASSERT_EQ(moves.size(), 1u);
  EXPECT_EQ(moves[0].location, gfx::PointF(725, 290));
  EXPECT_EQ(moves[0].ordinal_delta, gfx::Vector2dF(25, -10));
}

TEST(DrmDeskInputTest, AMotionStaysInsideAConfinement) {
  HeldCursor cursor(gfx::PointF(1900, 500));
  cursor.bounds = gfx::Rect(1000, 0, 920, 1080);
  std::vector<MouseMoveEventParams> moves;
  MoveDeskPointerBy(
      cursor, [&](const MouseMoveEventParams& move) { moves.push_back(move); },
      gfx::Vector2dF(200, 0));

  ASSERT_EQ(moves.size(), 1u);
  EXPECT_EQ(moves[0].location, gfx::PointF(1919, 500));
}

}  // namespace
}  // namespace ui
