// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_
#define COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_

#include <stdint.h>

#include <deque>
#include <optional>
#include <set>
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
// follows the first. What settled comes out one step at a time (`Next`), each
// applied as it is taken, so a key goes before anything after it moves the
// focus.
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
  // every one before on any desk (see DeskSerial). A focus request carries
  // the serial of the newest input its sender had handled, as an
  // xdg-activation token does.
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

  // One thing that became known, in input order.
  struct Step {
    enum class Kind {
      // A press settled. `focuses`: it moves the focus to the widget it
      // landed in.
      kPress,
      // `key`, which waited, goes now.
      kKey,
      // A focus request was decided.
      kGrant,
      // The compositor's own move of its keyboard to `window` took its turn.
      kCompositor,
    };
    Kind kind = Kind::kPress;
    bool focuses = false;
    KeyId key = 0;
    Grant grant;
    std::string window;

    bool operator==(const Step&) const = default;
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

  // Press `press` landed. Presses can land out of order: a tap lands at once
  // while an earlier press waits on a renderer's hit test. A press on the
  // shell settles once the shell answers it. Presses settle in the order they
  // started, so every press after an unsettled one waits.
  void PressLanded(Serial press, Landed where);

  // The shell answered press `press`, which landed on it.
  void PressAnswered(Serial press, ShellAnswer answer);

  // The next step that became known, applied: the focus moves, or a request
  // is decided, as it is taken. Nothing while the next thing waits for a
  // press. The caller takes every step after each call above.
  std::optional<Step> Next();

  // True if `key` goes now. False if it waits; `Next` gives it back.
  bool Key(KeyId key);

  // The window whose keys leave from the browser, or empty: then a key goes to
  // the focused widget.
  const std::string& KeyWindow() const;

  // The shell gives `window` the keys, or its own document (empty).
  void FocusWindow(std::string window);

  // The shell asks to give `window` the keys, or its own document (empty),
  // having handled every input up to `serial`. Granted unless a press that
  // focused settled after that input. A request for a press or an event still
  // settling is decided right after it, before any input after it; any other
  // after the inputs that came before it. `Next` gives the grant.
  void Request(std::string window, Serial serial);

  // The shell hears event `serial`, which it may answer by moving the focus:
  // a window opened or closed. Keys after it wait until the shell handled it
  // (`EventHandled`), so they go where its answer sent the focus.
  void ShellEvent(Serial serial);

  // The key that is going now, `key`, is an event the shell handles: a chord
  // it claimed, or a key for its own document. Its event waits as
  // ShellEvent's, before every input that waits, and so do `released`, keys
  // after it that `Next` gave back and that have not gone.
  void KeyEvent(Serial key, const std::deque<KeyId>& released);

  // Whether the shell's own document hears the keys: no window and no guest.
  bool ShellHasKeys() const;

  // The shell handled event `serial`: every ask it made for it came before.
  // Nothing for an event no longer waiting.
  void EventHandled(Serial serial);

  // Whether event `serial` still waits.
  bool EventWaits(Serial serial) const;

  // The shell's document went away: it handles no event that waits.
  void EventsGone();

  // The compositor moved its keyboard to `window`, or to the shell (empty),
  // on its own: a window opened, or the one with the keys closed. A guest
  // that has the keys keeps them. It takes its turn after the inputs before
  // it, so keys that wait go where the focus was. `Next` gives it.
  void CompositorFocused(std::string window);

  // Whether a move of the compositor's own waits for its turn in `Next`.
  bool CompositorMoveWaits() const;

  // `window` left the desk. If it has the keys, the shell takes them, for the
  // keys that wait too. A compositor never reuses a window id, so no press,
  // request or compositor line gives it the keys again.
  void WindowClosed(const std::string& window);

  // A new compositor took over. It numbers its windows afresh, so the ids of
  // the windows that closed with the old one are free again.
  void CompositorReplaced();

  // The shell's page stopped showing `window`. Its keys go back to the shell,
  // and a move of the compositor's to it that still waits moves nothing.
  void WindowLeftPage(const std::string& window);

  // Whether the desk is locked, as the compositor last said. While it is, a
  // press on a page or a window moves nothing: the shell keeps the keys, and
  // the lock screen takes the passphrase. It applies at once, to keys that
  // wait too.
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

  // An event the shell hears, until it handled it.
  struct EventMark {
    Serial serial = 0;
    bool handled = false;
  };

  struct RequestMark {
    std::string window;
    Serial serial = 0;
  };

  // The compositor focused `window`.
  struct CompositorMark {
    std::string window;
  };

  // What the settled press `press` does to the focus.
  bool Apply(const PressMark& press);
  Grant Decide(const RequestMark& request);
  void Focused(std::string window);
  void Hold(Holder holder, std::string window);

  // Unsettled presses and events, and the keys, requests and lines behind
  // them, oldest first. Between calls to `Next`, empty or starting with an
  // unsettled press or event.
  std::deque<
      std::variant<PressMark, KeyId, RequestMark, CompositorMark, EventMark>>
      waiting_;
  std::set<std::string> closed_;
  // The serial of the newest press that settled and focused.
  Serial focused_by_ = 0;
  bool locked_ = false;
  Holder holder_ = Holder::kShell;
  // The window that holds the keys while `holder_` is kWindow.
  std::string key_window_;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_H_
