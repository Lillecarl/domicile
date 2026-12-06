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
    // Whether the browser holds pointer input for the shell's renderer that
    // it has not sent, or not had acknowledged. A key waits for it: the shell
    // forwards that input to a window, and the window must hear it first.
    // `InputSettled` follows once this may have changed.
    virtual bool InputPending() = 0;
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
  // The presses on the shell that wait for its renderer's ack, and what it
  // answered of them.
  std::map<uint64_t, DeskFocus::ShellAnswer> answering_;
  WindowKeys keys_;
  bool locked_ = false;
  // Whether the last key press went past the page, so its character does.
  bool char_taken_ = false;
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
