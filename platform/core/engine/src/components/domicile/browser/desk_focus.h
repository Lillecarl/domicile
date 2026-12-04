// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_
#define COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_

#include <stdint.h>

#include <deque>
#include <string>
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

  // What the shell's document did with a press on it, by its own hit test:
  // what was drawn on top where the press landed.
  struct ShellAnswer {
    // Whether the press took the focus: a text field, an `<app>`, an element
    // marked to take it.
    bool takes = false;
    // The window whose `<app>` was pressed, or empty.
    std::string window;

    bool operator==(const ShellAnswer&) const = default;
  };

  // What became known.
  struct Settled {
    // Each press that settled, oldest first: whether it moves the focus to
    // the widget it landed in.
    std::vector<bool> focuses;
    // The keys that waited on those presses, oldest first. They go after the
    // focus moved.
    std::vector<KeyId> released;

    bool operator==(const Settled&) const = default;
  };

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

  // The oldest press still being targeted landed. A press on the shell
  // settles once the shell answers it, and every press after it waits.
  Settled PressLanded(Landed where);

  // The shell answered the oldest press on it that waits for an answer.
  Settled PressAnswered(ShellAnswer answer);

  // The window whose keys leave from the browser, or empty: then a key goes to
  // the focused widget.
  const std::string& KeyWindow() const;

  // The shell gives `window` the keys, or its own document (empty).
  void FocusWindow(std::string window);

  // The compositor moved its keyboard to `window`, or to the shell (empty),
  // on its own: a window opened, or the one with the keys closed. A page that
  // has the keys keeps them.
  void CompositorFocused(std::string window);

  // `window` left the desk.
  void WindowClosed(const std::string& window);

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
  // Who hears the keys.
  enum class Holder { kShell, kGuest, kWindow };

  struct PressMark {
    enum class State { kTargeting, kAnswering, kSettled };
    State state = State::kTargeting;
    Landed where = Landed::kNowhere;
    ShellAnswer answer;
  };

  // Moves the presses at the front that settled, and the keys behind them,
  // out of `waiting_`, in order.
  Settled Drain();
  // What the settled press `press` does to the focus.
  bool Apply(const PressMark& press);
  void Hold(Holder holder, std::string window);

  // Unresolved presses and the keys behind them, oldest first. Empty or
  // starting with a press.
  std::deque<std::variant<PressMark, KeyId>> waiting_;
  std::vector<gfx::RectF> takes_;
  bool locked_ = false;
  Holder holder_ = Holder::kShell;
  // The window that holds the keys while `holder_` is kWindow.
  std::string key_window_;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_
