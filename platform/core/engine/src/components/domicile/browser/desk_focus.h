// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_
#define COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_

#include <stdint.h>

#include <deque>
#include <string>
#include <variant>
#include <vector>

namespace domicile {

// The order and rules by which a press moves a desk's focus, who hears the
// keys, and when a key may go.
//
// The browser picks a key's target when the key arrives. A press moves the
// focus once two things are known: where its target is, which the router may
// have to ask a renderer, and, for a press on the shell, what the shell's
// document did with it, which only its own hit test knows: a menu drawn over a
// window keeps the focus, the window under it takes it. A key typed before
// both are known waits, so it goes where the press sent the focus.
//
// Presses settle in the order they started, so a key between two presses
// follows the first.
//
// One per desk page, on the UI thread.
class DeskFocus {
 public:
  // Where a press landed.
  enum class Landed {
    // A `<webview>` guest. It takes the focus.
    kGuest,
    // The shell page. Its answer says.
    kShell,
    // Nothing: the press was dropped. The focus stays.
    kNowhere,
  };

  // A key, by an id the caller keeps.
  using KeyId = uint64_t;

  // The order of an input: each press and each key gets one, larger than
  // every one before. A focus request carries the serial of the newest input
  // its sender had handled, as an xdg-activation token does.
  using Serial = uint64_t;

  // What became of a focus request.
  struct Grant {
    // The window asked for, or empty for the shell's own document.
    std::string window;
    // False when a press that focused came after the request's serial, or
    // the desk is locked: the keys stay where that press put them.
    bool granted = false;

    bool operator==(const Grant&) const = default;
  };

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
    // The focus requests decided, oldest first.
    std::vector<Grant> grants;

    bool operator==(const Settled&) const = default;
  };

  DeskFocus();
  DeskFocus(const DeskFocus&) = delete;
  DeskFocus& operator=(const DeskFocus&) = delete;
  ~DeskFocus();

  // A number for a key, in order with the presses.
  Serial Stamp();

  // A press began targeting. Keys after it wait until it settles. Returns its
  // serial.
  Serial PressStarted();

  // The oldest press still being targeted landed. A press on the shell
  // settles once the shell answers it, and every press after it waits.
  Settled PressLanded(Landed where);

  // The shell answered the oldest press on it that waits for an answer.
  Settled PressAnswered(ShellAnswer answer);

  // True if `key` goes now. False if it waits behind a press; a later
  // `PressLanded` or `PressAnswered` releases it.
  bool Key(KeyId key);

  // The window whose keys leave from the browser, or empty: then a key goes to
  // the focused widget.
  const std::string& KeyWindow() const;

  // The shell gives `window` the keys, or its own document (empty).
  void FocusWindow(std::string window);

  // The shell asks to give `window` the keys, or its own document (empty),
  // having handled every input up to `serial`. Granted unless a press that
  // focused settled after that input. A request for a press still settling
  // is decided right after that press, before any input after it.
  Settled Request(std::string window, Serial serial);

  // The compositor moved its keyboard to `window`, or to the shell (empty),
  // on its own: a window opened, or the one with the keys closed. A page that
  // has the keys keeps them.
  void CompositorFocused(std::string window);

  // `window` left the desk.
  void WindowClosed(const std::string& window);

  // The shell's page stopped showing `window`. Its keys go back to the shell.
  void WindowLeftPage(const std::string& window);

  // Whether the desk is locked, as the compositor last said. While it is, a
  // press on a page or a window moves nothing: the shell keeps the keys, and
  // the lock screen takes the passphrase.
  void SetLocked(bool locked);

 private:
  // Who hears the keys.
  enum class Holder { kShell, kGuest, kWindow };

  struct PressMark {
    enum class State { kTargeting, kAnswering, kSettled };
    State state = State::kTargeting;
    Landed where = Landed::kNowhere;
    ShellAnswer answer;
    Serial serial = 0;
  };

  struct RequestMark {
    std::string window;
    Serial serial = 0;
  };

  // Moves the presses at the front that settled, and the keys behind them,
  // out of `waiting_`, in order.
  Settled Drain();
  // What the settled press `press` does to the focus.
  bool Apply(const PressMark& press);
  Grant Decide(const RequestMark& request);
  void Hold(Holder holder, std::string window);

  // Unsettled presses, the keys and requests behind them, oldest first.
  // Empty or starting with a press.
  std::deque<std::variant<PressMark, KeyId, RequestMark>> waiting_;
  Serial next_serial_ = 1;
  // The serial of the newest press that settled and focused.
  Serial focused_by_ = 0;
  bool locked_ = false;
  Holder holder_ = Holder::kShell;
  // The window that holds the keys while `holder_` is kWindow.
  std::string key_window_;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_
