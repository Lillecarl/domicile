// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_
#define COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_

#include <stdint.h>

#include <deque>
#include <variant>
#include <vector>

#include "ui/gfx/geometry/rect_f.h"

namespace gfx {
class PointF;
}  // namespace gfx

namespace domicile {

// The order and rules by which a press moves a desk's focus, and when a key
// may go.
//
// The browser picks a key's widget when the key arrives, from the WebContents
// it has focused. The shell's renderer learns of a press later. So a press
// moves the focus in the browser, when its target is known, by what the shell
// published about the point it landed on. A key typed while a press is still
// being targeted waits for it: a rounded window makes the renderer answer the
// hit test, and a key must not overtake that.
//
// The focus itself stays where content keeps it, the focused WebContents.
// This decides only whether a press changes it, and holds keys meanwhile, so
// there is no second copy to drift.
//
// Presses resolve in the order they started, as `RenderWidgetTargeter`
// resolves them, so a key between two presses follows the first.
//
// One per desk page, on the UI thread.
class DeskFocus {
 public:
  // Where a press landed.
  enum class Landed {
    // A `<webview>` guest. It takes the focus.
    kGuest,
    // The shell page. `Policy` says.
    kShell,
    // Nothing: the press was dropped. The focus stays.
    kNowhere,
  };

  // What a press on the shell does to the focus.
  enum class Policy {
    // A field, or anything else the shell marked to take the keys.
    kTakes,
    // Reload, a bar button, a scroll: the keys stay where they were.
    kKeeps,
  };

  // A key, by an id the caller keeps.
  using KeyId = uint64_t;

  struct Landing {
    // Whether the press moves the focus to where it landed.
    bool focuses = false;
    // The keys that waited on the press, oldest first. They go after the
    // focus moved.
    std::vector<KeyId> released;

    bool operator==(const Landing&) const = default;
  };

  DeskFocus();
  DeskFocus(const DeskFocus&) = delete;
  DeskFocus& operator=(const DeskFocus&) = delete;
  ~DeskFocus();

  // A press began targeting. Keys after it wait until it resolves.
  void PressStarted();

  // The oldest unresolved press resolved. `policy` matters only on the shell.
  Landing PressLanded(Landed where, Policy policy);

  // True if `key` goes now. False if it waits behind a press; a later
  // `PressLanded` releases it.
  bool Key(KeyId key);

  // Where on the shell a press takes the focus, in the shell widget's DIPs:
  // the border boxes of its text fields, `<app>`s and elements marked to take
  // it, as its document last published them. A press anywhere else on the
  // shell keeps the focus.
  void SetTakesRegions(std::vector<gfx::RectF> regions);

  // What a press at `at` on the shell does, by the regions last set.
  Policy ShellPolicyAt(const gfx::PointF& at) const;

  // Whether the desk is locked, as the compositor last said. While it is, a
  // press on a page moves nothing: the shell keeps the keys, and the lock
  // screen takes the passphrase.
  void SetLocked(bool locked);

 private:
  struct PressMark {};
  // Unresolved presses and the keys behind them, oldest first. Empty or
  // starting with a press.
  std::deque<std::variant<PressMark, KeyId>> waiting_;
  std::vector<gfx::RectF> takes_;
  bool locked_ = false;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_
