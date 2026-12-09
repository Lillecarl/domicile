// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_OWNER_H_
#define COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_OWNER_H_

#include <stdint.h>

#include <deque>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/raw_ref.h"
#include "components/domicile/browser/desk_focus.h"
#include "components/domicile/browser/shortcut_registry.h"
#include "components/domicile/browser/window_keys.h"

namespace domicile {

// The owner of a shell page's focus, as content asks it (see
// content/public/browser/domicile_focus_owner.h), with no browser in it: the
// page, its renderer and its channel are the `Client`'s. DeskFocus orders the
// presses and keys; this ties them to content's presses, the shell's answers
// and acks, and the compositor.
//
// One per shell page, on the UI thread.
class DeskFocusOwner {
 public:
  // What the owner tells the shell and the compositor, in the order it
  // decides.
  class Client {
   public:
    virtual ~Client() = default;
    // The shell's main frame, as its channel knows it.
    virtual Page ShellPage() const = 0;
    // The compositor gives `window` its keyboard, or takes it (empty).
    virtual void SendFocus(const std::string& window) = 0;
    // The shell's ask for `window` was refused.
    virtual void TellFocusRefused(const std::string& window) = 0;
    // Whether the window with the keys holds a shortcuts inhibitor, when that
    // changes. Its grabbed gestures and modifier taps then go to it, as its
    // grabbed chords go to it as keys.
    virtual void TellInhibits(bool inhibits) = 0;
    // `window` hears a key. `delivered`: the shell hears that it typed.
    virtual void SendKey(const std::string& window,
                         uint32_t keycode,
                         bool down,
                         bool delivered) = 0;
    // A press of key `key` goes to the shell's own document, which may answer
    // it by asking for the keys. The client asks the shell's renderer for a
    // mark after the key, and calls `EventHandled(key)` once the page says
    // it: the page's asks for the key come before.
    virtual void MarkShellKey(DeskFocus::Serial key) = 0;
    // Which of the page's documents a key for the page goes to now: the
    // shell's, or a guest's. Any number that tells them apart.
    virtual uint64_t KeyTarget() = 0;
    // What `KeyTarget` says for the shell's own document.
    virtual uint64_t ShellKeyTarget() = 0;
    // Whether the browser holds pointer input for the shell's renderer that
    // it has not sent, or not had acknowledged. A key waits for it: the shell
    // forwards that input to a window, and the window must hear it first.
    // `InputSettled` follows once this may have changed.
    virtual bool InputPending() = 0;
    // Whether the shell's renderer got pointer input since the last mark
    // asked of it (`MarkShellKey`). A hover there may make the shell ask for
    // the keys, so a key after it waits for a mark.
    virtual bool ShellInputUnmarked() = 0;
  };

  // A key as content received it.
  struct KeyEvent {
    enum class Kind { kPress, kRelease, kChar };
    Kind kind = Kind::kPress;
    // The Linux evdev code, or 0: no window can hear the key.
    uint32_t evdev = 0;
    Modifiers held;
    // A press the platform repeats while the key is held.
    bool repeat = false;
    // Whether the layout makes the key a modifier.
    bool modifier = false;
  };

  DeskFocusOwner(Client& client, ShortcutRegistry& registry, bool locked);
  DeskFocusOwner(const DeskFocusOwner&) = delete;
  DeskFocusOwner& operator=(const DeskFocusOwner&) = delete;
  ~DeskFocusOwner();

  void SetLocked(bool locked);

  // What the shell's channel heard: the shell asks for `window`'s keys,
  // having handled every input up to `serial`.
  void Requested(const std::string& window, DeskFocus::Serial serial);
  // The compositor moved its keyboard on its own.
  void CompositorFocused(const std::string& window);
  void Closed(const std::string& window);
  void Inhibits(const std::string& window, bool inhibits);
  // A new compositor took over: its keyboard is on the shell, it owes no word
  // of the old one's moves, and it numbers its windows afresh.
  void CompositorReplaced();
  // The page bound a new channel: it hears again whether the keys' window
  // inhibits.
  void ChannelBound();

  // The shell's page shows `window` nowhere any more.
  void LeftPage(const std::string& window);

  // The shell hears event `serial` of the compositor's: a window opened or
  // closed. The keys after it wait until the shell handled it.
  void ShellEvent(DeskFocus::Serial serial);
  // The shell claimed the chord of the key that is going now. The keys after
  // it wait until the shell handled the chord. Returns the chord's serial.
  DeskFocus::Serial ChordClaimed();
  // The shell handled event `serial`, and asked for the keys before it if it
  // moves them.
  void EventHandled(DeskFocus::Serial serial);
  // The shell has not handled event `serial` in the time it gets. The keys go
  // on as if it had, so a shell that hangs holds no key for long.
  void EventOverdue(DeskFocus::Serial serial);

  // content::DomicileFocusOwner, with the landed WebContents already told
  // apart.
  DeskFocus::Serial PressStarted();
  uint64_t PressLanded(DeskFocus::Serial press,
                       DeskFocus::Landed where,
                       base::OnceClosure focus);
  void PressFinished();
  void PressAnswered(uint64_t press, bool takes, const std::string& window);
  void PressAcked(uint64_t press);
  // The shell has not answered press `press` in the time it gets. It settles
  // as answered so far, or as keeping the focus, so a shell that hangs holds
  // no key for long. Nothing for a press already settled.
  void PressOverdue(uint64_t press);
  bool KeyMustWait();
  void HoldKey(base::OnceClosure send);
  bool TakeKey(const KeyEvent& event);

  // The shell's renderer acknowledged input: `Client::InputPending` may have
  // changed.
  void InputSettled();

  // The window whose keys leave from the browser, or empty.
  const std::string& KeyWindow() const { return desk_.KeyWindow(); }

  // The shell's renderer went away, or its document was replaced: it answers
  // nothing more, so the presses waiting on it settle unanswered.
  void AnswersGone();

  // The browser's focus left the shell's page, for a dialog or another
  // top-level window. The releases of the keys held for a window will not
  // come, so each window hears them now.
  void FocusLeft();

 private:
  // The focus may have moved: the compositor and the channel hear of it.
  void Moved();
  // Takes the compositor's keyboard back from a window a press took the keys
  // from.
  void TellCompositor();
  void TellInhibits();
  bool KeyWindowInhibits() const;
  void Answer(const DeskFocus::Grant& grant);
  // Takes every step DeskFocus has, in order: a key goes before a step after
  // it moves the focus. A press still landing stops it at the first key.
  void Pump();
  // DeskFocus let `key` go. It goes now, or waits for the input before it.
  void Release(DeskFocus::KeyId key);
  void Send(DeskFocus::KeyId key);
  // The key going now is an event the shell handles: the keys after it wait.
  DeskFocus::Serial HoldAfterKey();
  // If the shell got pointer input since its last mark, `keys` wait for a
  // new mark, and the shell's asks before it go first. False otherwise.
  bool HoldForShellMark(const std::deque<DeskFocus::KeyId>& keys);
  // Each window hears every key it holds come up.
  void LetGo();

  const raw_ref<Client> client_;
  const raw_ref<ShortcutRegistry> registry_;
  DeskFocus desk_;
  // The presses that have not settled, in the order they started: the order
  // DeskFocus settles them in.
  std::deque<DeskFocus::Serial> unsettled_;
  // The key `KeyMustWait` just held, until `HoldKey` hands it over.
  std::optional<DeskFocus::KeyId> waiting_key_;
  // Whether DeskFocus let that key go already, so only the input before it
  // holds it.
  bool waiting_key_free_ = false;
  // The keys DeskFocus let go that wait for the input before them, oldest
  // first. Every step after the first waits too.
  std::deque<DeskFocus::KeyId> gated_;
  std::map<DeskFocus::KeyId, base::OnceClosure> held_;
  // How to focus where each press that landed and has not settled landed.
  std::map<DeskFocus::Serial, base::OnceClosure> focuses_;
  // The keys held behind a press when the page lost focus: their releases
  // went elsewhere, so each comes up as soon as its press goes.
  std::set<DeskFocus::KeyId> left_behind_;
  // The first key a press released while it landed. It and every step after
  // it wait for PressFinished.
  std::optional<DeskFocus::KeyId> after_landing_;
  bool landing_ = false;
  // Whether Send runs a key now. The loop that called it pumps after.
  bool sending_ = false;
  // Whether HoldForShellMark asks for a mark now. A client that says it at
  // once must not pump before the key it holds is handed over.
  bool marking_ = false;
  // Whether the key `KeyMustWait` just held waits for the shell's mark.
  bool waiting_for_mark_ = false;
  // The presses on the shell that wait for its renderer's ack, and what it
  // answered of them.
  std::map<uint64_t, DeskFocus::ShellAnswer> answering_;
  WindowKeys keys_;
  bool locked_ = false;
  // Whether the last key press went past the page, so its character does.
  bool char_taken_ = false;
  // The document each key held down on the page went to (Client::KeyTarget).
  std::map<uint32_t, uint64_t> page_keys_;
  // The window that has the compositor's keyboard now, or empty for the
  // shell: by what the owner sent and what the compositor said, as each
  // arrived.
  std::string compositor_now_;
  // What the owner sent the compositor that it has not yet told of, oldest
  // first. It tells every page of each change of its keyboard, in order, so
  // word of one of these is no move of its own. A send that changed nothing
  // is never told of: the word of a later one drops it.
  std::deque<std::string> unechoed_;
  // The compositor's last word of where its keyboard is.
  std::string heard_;
  // The windows that hold a shortcuts inhibitor.
  std::set<std::string> inhibiting_;
  // What the channel last heard from TellInhibits.
  bool told_inhibits_ = false;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DESK_FOCUS_OWNER_H_
