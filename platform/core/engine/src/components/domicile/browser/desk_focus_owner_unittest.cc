// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_focus_owner.h"

#include <stdint.h>

#include <algorithm>
#include <array>
#include <deque>
#include <map>
#include <optional>
#include <ostream>
#include <random>
#include <set>
#include <sstream>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/raw_ptr.h"
#include "components/domicile/browser/desk_focus.h"
#include "components/domicile/browser/desk_serial.h"
#include "components/domicile/browser/shortcut_registry.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

using Landed = DeskFocus::Landed;
using KeyEvent = DeskFocusOwner::KeyEvent;
using ShellAnswer = DeskFocus::ShellAnswer;

constexpr Page kShellPage{1, 1};
// evdev KEY_A. Alt+A is grabbed `whileInhibited`, Ctrl+A is not.
constexpr uint32_t kA = 30;

// Where a key went.
struct Where {
  enum class To { kShell, kGuest, kWindow, kTaken };
  To to = To::kShell;
  std::string window;

  bool operator==(const Where&) const = default;
};

void PrintTo(const Where& where, std::ostream* out) {
  switch (where.to) {
    case Where::To::kShell:
      *out << "the shell";
      break;
    case Where::To::kGuest:
      *out << "a guest";
      break;
    case Where::To::kWindow:
      *out << "window " << where.window;
      break;
    case Where::To::kTaken:
      *out << "nowhere (a chord)";
      break;
  }
}

// A shell page as content, the shell's renderer and the compositor see it,
// around a real owner and a real shortcut registry.
class World : public DeskFocusOwner::Client {
 public:
  World()
      : channel_(registry_.AddChannel(
            kShellPage,
            base::BindRepeating(&World::Chorded, base::Unretained(this)),
            base::DoNothing(), base::DoNothing())),
        owner_(*this, registry_, /*locked=*/false) {
    registry_.Grab(channel_, Chord{.keycode = kA, .alt = true},
                   /*while_inhibited=*/true);
    registry_.Grab(channel_, Chord{.keycode = kA, .ctrl = true});
  }

  DeskFocusOwner& owner() { return owner_; }

  // The owner hears of each chord the registry claims, as the browser's glue
  // has it hear: the keys after it then wait for the shell's answer.
  void AnswerChords() {
    registry_.SetClaimedSink(
        base::BindRepeating(&World::Claimed, base::Unretained(this)));
  }

  // The serial of each chord the owner heard of.
  const std::vector<DeskFocus::Serial>& claimed() const { return claimed_; }

  // The shell's renderer says no mark after a key for its document until a
  // test says it handled the key. Otherwise it says each at once.
  void HoldShellMarks() { hold_shell_marks_ = true; }

  // The shell's renderer got pointer input, a hover say, and said no mark
  // since.
  void PointerOnShell() { shell_input_unmarked_ = true; }

  // The serial of each key for the shell's document the owner marked.
  const std::vector<DeskFocus::Serial>& shell_keys() const {
    return shell_keys_;
  }

  // Where the compositor's side of the run is told, for a failure's trace.
  void LogTo(std::ostream* log) { log_ = log; }

  // Content lands press `press` and hands it to its widget.
  uint64_t Land(DeskFocus::Serial press, Landed where) {
    const uint64_t number = owner_.PressLanded(
        press, where,
        base::BindOnce(&World::Focus, base::Unretained(this), where));
    owner_.PressFinished();
    return number;
  }

  // A person types key `key`. Content sends it now, or holds it.
  void Type(size_t key, const KeyEvent& event) {
    if (owner_.KeyMustWait()) {
      ++waited_;
      owner_.HoldKey(base::BindOnce(&World::Deliver, base::Unretained(this),
                                    key, event));
      return;
    }
    Deliver(key, event);
  }

  // The shell's document takes the focus from a guest without asking for the
  // keys yet, as it blurs a <webview> that leaves the screen.
  void ShellTakesFocus() { focus_ = Where::To::kShell; }

  // The glue focuses the shell's page as the desk locks. The compositor says
  // so after the moves it already told of.
  void Lock(bool locked) {
    while (Said()) {
    }
    locked_ = locked;
    owner_.SetLocked(locked);
    if (locked) {
      focus_ = Where::To::kShell;
    }
  }

  const std::map<size_t, std::vector<Where>>& delivered() const {
    return delivered_;
  }
  const std::vector<size_t>& delivery_order() const { return order_; }
  const std::vector<std::string>& locked_sends() const {
    return locked_sends_;
  }
  int waited() const { return waited_; }
  const std::vector<std::string>& told() const { return told_; }
  int told_twice() const { return told_twice_; }
  // The serial the shell heard with each chord.
  const std::vector<DeskFocus::Serial>& chord_serials() const {
    return chord_serials_;
  }

  // The compositor moved its keyboard: telling it the same window again is
  // news to it.
  void CompositorMoved() { last_told_.reset(); }

  // The compositor moves its keyboard to `window` on its own. Returns false
  // if it has it already: then it says nothing. The words it owes come first,
  // as its messages keep their order; a send it has not read yet comes after.
  bool CompositorMoves(const std::string& window) {
    while (Said()) {
    }
    if (window == compositor_focus_) {
      return false;
    }
    CompositorSays(window);
    return true;
  }

  // The compositor tells of a move of its own to `window`.
  void CompositorSays(const std::string& window) {
    compositor_focus_ = window;
    CompositorMoved();
    Heard(window);
    owner_.CompositorFocused(window);
  }

  // Whether the owner sent `window` and heard no word of it yet: then a word
  // of `window` is, to the owner, the word of that send.
  bool Owed(const std::string& window) const {
    return std::ranges::find(owed_, window) != owed_.end();
  }

  // The compositor reads the oldest move the owner sent it. Returns false if
  // none waits. It ignores a window it no longer has, and tells of a change
  // only.
  bool Apply() {
    if (sends_.empty()) {
      return false;
    }
    const std::string window = sends_.front();
    sends_.pop_front();
    if (log_) {
      *log_ << "\n  the compositor reads \"" << window << "\"";
    }
    if (!closed_.contains(window) && window != compositor_focus_) {
      compositor_focus_ = window;
      echoes_.push_back(window);
    }
    return true;
  }

  // The compositor tells every page of the move the owner sent it, as it
  // tells of each change of its focus, reading the next send first if it owes
  // no word yet. Returns false if it owes none.
  bool Echo() {
    while (echoes_.empty() && Apply()) {
    }
    return Said();
  }

  void Close(const std::string& window) {
    while (Said()) {
    }
    closed_.insert(window);
    std::erase(owed_, window);
    if (compositor_focus_ == window) {
      compositor_focus_.clear();
    }
    CompositorMoved();
    owner_.Closed(window);
  }

  // DeskFocusOwner::Client:
  Page ShellPage() const override { return kShellPage; }
  void SendFocus(const std::string& window) override {
    if (last_told_ == window) {
      ++told_twice_;
    }
    last_told_ = window;
    told_.push_back(window);
    if (log_) {
      *log_ << "\n  the owner sends \"" << window << "\"";
    }
    sends_.push_back(window);
    // As the owner keeps them: the newest eight.
    if (owed_.size() == 8) {
      owed_.pop_front();
    }
    owed_.push_back(window);
  }

  // Delivers one word the compositor already said. Returns false if it owes
  // none.
  bool Said() {
    if (echoes_.empty()) {
      return false;
    }
    const std::string window = echoes_.front();
    echoes_.pop_front();
    if (log_) {
      *log_ << "\n  the compositor says \"" << window << "\"";
    }
    // A word of the compositor's can disagree with the desk, and the owner
    // then tells it again.
    CompositorMoved();
    Heard(window);
    owner_.CompositorFocused(window);
    return true;
  }

  // The owner takes a word of a window it sent as the word of that send.
  void Heard(const std::string& window) {
    if (auto sent = std::ranges::find(owed_, window); sent != owed_.end()) {
      owed_.erase(owed_.begin(), std::next(sent));
      while (!owed_.empty() && owed_.front() == window) {
        owed_.pop_front();
      }
    }
  }
  void TellFocusRefused(const std::string& window) override {}
  void TellInhibits(bool inhibits) override { inhibits_.push_back(inhibits); }
  void SendKey(const std::string& window,
               uint32_t keycode,
               bool down,
               bool delivered) override {
    if (locked_ && down) {
      locked_sends_.push_back(window);
    }
    if (!down) {
      released_.emplace_back(window, keycode);
    }
    sent_to_ = window;
  }
  void MarkShellKey(DeskFocus::Serial key) override {
    shell_input_unmarked_ = false;
    shell_keys_.push_back(key);
    if (!hold_shell_marks_) {
      owner_.EventHandled(key);
    }
  }
  uint64_t KeyTarget() override { return static_cast<uint64_t>(focus_) + 1; }
  uint64_t ShellKeyTarget() override {
    return static_cast<uint64_t>(Where::To::kShell) + 1;
  }
  bool InputPending() override { return input_pending_; }
  bool ShellInputUnmarked() override { return shell_input_unmarked_; }

  // The browser holds input for the shell's renderer, or it was acknowledged.
  void HoldInput(bool pending) {
    input_pending_ = pending;
    owner_.InputSettled();
  }

  // Where the compositor's keyboard is.
  const std::string& compositor_focus() const { return compositor_focus_; }

  // Each word the channel had of whether the keys' window inhibits.
  const std::vector<bool>& inhibits() const { return inhibits_; }

  // Each key a window heard come up, in order.
  const std::vector<std::pair<std::string, uint32_t>>& released() const {
    return released_;
  }

 private:
  void Chorded(Chord chord) { chord_serials_.push_back(DeskSerial::Current()); }

  void Claimed(const Page& page) {
    EXPECT_EQ(page, kShellPage);
    claimed_.push_back(owner_.ChordClaimed());
  }

  void Focus(Landed where) {
    focus_ = where == Landed::kGuest ? Where::To::kGuest : Where::To::kShell;
  }

  void Deliver(size_t key, const KeyEvent& event) {
    sent_to_.reset();
    Where where;
    if (!owner_.TakeKey(event)) {
      where.to = focus_;
    } else if (sent_to_.has_value()) {
      where = Where{.to = Where::To::kWindow, .window = *sent_to_};
    } else {
      where.to = Where::To::kTaken;
    }
    delivered_[key].push_back(where);
    order_.push_back(key);
  }

  ShortcutRegistry registry_;
  const ShortcutRegistry::ChannelId channel_;
  DeskFocusOwner owner_;
  bool locked_ = false;
  bool input_pending_ = false;
  // The widget content focused last.
  Where::To focus_ = Where::To::kShell;
  std::optional<std::string> sent_to_;
  std::map<size_t, std::vector<Where>> delivered_;
  std::vector<size_t> order_;
  std::vector<std::string> locked_sends_;
  int waited_ = 0;
  std::vector<std::string> told_;
  std::optional<std::string> last_told_;
  int told_twice_ = 0;
  std::vector<DeskFocus::Serial> chord_serials_;
  std::vector<DeskFocus::Serial> claimed_;
  bool hold_shell_marks_ = false;
  bool shell_input_unmarked_ = false;
  std::vector<DeskFocus::Serial> shell_keys_;
  std::vector<std::pair<std::string, uint32_t>> released_;
  std::vector<bool> inhibits_;
  // Where the compositor's keyboard is, the moves it owes the pages word of,
  // and the windows gone from it.
  std::string compositor_focus_;
  // What the owner sent that the compositor has not read yet, and what it
  // sent and heard no word of.
  std::deque<std::string> sends_;
  std::deque<std::string> owed_;
  std::deque<std::string> echoes_;
  std::set<std::string> closed_;
  raw_ptr<std::ostream> log_ = nullptr;
};

// One thing in the order the person and the shell made it: an input, or a
// line from the shell or the compositor.
struct Step {
  enum class Kind {
    kPress,
    kKey,
    kRequest,
    kCompositorFocused,
    kClosed,
    kLeftPage,
    kInhibits,
    kLock,
  };
  Kind kind = Kind::kKey;
  // After how many inputs it falls. At the same count: the input, then the
  // asks for that input while it still settled, then other lines, each in
  // the order they arrived.
  size_t after = 0;
  int phase = 0;
  size_t seq = 0;
  // kPress: where it landed, and the shell's answer as the owner had it when
  // the press settled.
  Landed where = Landed::kNowhere;
  std::optional<ShellAnswer> answer;
  // kKey.
  size_t key = 0;
  KeyEvent event;
  // The lines.
  std::string window;
  // kPress and kKey: the input's serial in the run. kRequest: the serial
  // asked with.
  DeskFocus::Serial serial = 0;
  bool flag = false;
  // kCompositorFocused: the window left the page or closed while the line
  // still waited behind a press, so it moved nothing.
  bool dropped = false;
};

// A random interleaving of presses, landings, the shell's answers and acks,
// keys, and lines from the shell and the compositor, played against one
// owner. Every press, answer and line comes late by a random amount.
class Interleaving {
 public:
  // DeskSerial is process-wide: a run starts from no input, as its owner does.
  // `late_reads`: the compositor reads the owner's sends late, so a move of
  // its own can come between a send and its reading. No replay without delays
  // can say where the keys go then: the compositor may apply a send after its
  // own move. Off, it reads each send before it moves on its own.
  explicit Interleaving(uint64_t seed, bool late_reads = true)
      : random_(seed), late_reads_(late_reads) {
    DeskSerial::Set(0);
    world_.LogTo(&trace_);
  }

  void Act() {
    switch (Pick(17)) {
      case 0:
      case 1:
        StartPress();
        break;
      case 2:
      case 3:
        LandPress();
        break;
      case 4:
        AnswerPress();
        break;
      case 5:
      case 6:
        AckPress();
        break;
      case 7:
        DeliverRequest();
        break;
      case 8:
        requests_.push_back({Window(), DeskSerial::Current()});
        Log() << "the shell will ask for \"" << requests_.back().first
              << "\" at " << requests_.back().second;
        break;
      case 9:
      case 10:
        PressKey();
        break;
      case 11:
        ReleaseKey();
        break;
      case 12:
        CompositorFocused();
        break;
      case 13:
        WindowLine();
        break;
      case 14:
        Rare();
        break;
      case 15:
        if (world_.Said()) {
          Log() << "the compositor tells of the owner's move";
        }
        break;
      case 16:
        if (world_.Apply()) {
          Log() << "the compositor reads the owner's move";
        }
        break;
    }
  }

  // Everything late arrives.
  void Flush() {
    while (!targeting_.empty()) {
      LandPress();
    }
    while (AnswerPress()) {
    }
    for (size_t press : answering_) {
      if (!presses_[press].acked) {
        Ack(press);
      }
    }
    while (!requests_.empty()) {
      DeliverRequest();
    }
    while (world_.Echo()) {
    }
  }

  World& world() { return world_; }
  size_t keys() const { return keys_; }
  const std::map<size_t, size_t>& pressed_by() const { return pressed_by_; }
  std::string Trace() const {
    return trace_.str() + "\n  and the replay:" + replay_trace_.str();
  }

  // The same steps in the order the person and the shell made them, each
  // press settled before the next input: what no delay gives.
  std::map<size_t, Where> Replay() const {
    std::vector<Step> order = script_;
    std::ranges::stable_sort(order, {}, [](const Step& step) {
      return std::tuple(step.after, step.phase, step.seq);
    });
    World world;
    world.LogTo(&replay_trace_);
    // Serials are process-wide: the replay numbers its inputs anew.
    std::map<DeskFocus::Serial, DeskFocus::Serial> serials = {{0, 0}};
    for (const Step& step : order) {
      if (step.dropped) {
        continue;
      }
      replay_trace_ << "\n  " << static_cast<int>(step.kind) << " after "
                    << step.after << " key " << step.key << " \""
                    << step.window << "\" " << step.flag;
      switch (step.kind) {
        case Step::Kind::kPress: {
          const DeskFocus::Serial press = world.owner().PressStarted();
          serials[step.serial] = press;
          const uint64_t number = world.Land(press, step.where);
          if (number != 0) {
            if (step.answer.has_value()) {
              world.owner().PressAnswered(number, step.answer->takes,
                                          step.answer->window);
            }
            world.owner().PressAcked(number);
          }
          break;
        }
        case Step::Kind::kKey:
          world.Type(step.key, step.event);
          serials[step.serial] = DeskSerial::Current();
          break;
        case Step::Kind::kRequest: {
          auto serial = serials.find(step.serial);
          EXPECT_NE(serial, serials.end())
              << "an ask with serial " << step.serial << " before its input";
          world.owner().Requested(
              step.window, serial == serials.end() ? 0 : serial->second);
          break;
        }
        case Step::Kind::kCompositorFocused:
          world.CompositorSays(step.window);
          break;
        case Step::Kind::kClosed:
          world.Close(step.window);
          break;
        case Step::Kind::kLeftPage:
          world.owner().LeftPage(step.window);
          break;
        case Step::Kind::kInhibits:
          world.owner().Inhibits(step.window, step.flag);
          break;
        case Step::Kind::kLock:
          world.Lock(step.flag);
          break;
      }
      // The compositor reads each move and tells of it at once.
      while (world.Echo()) {
      }
    }
    EXPECT_EQ(world.waited(), 0) << "a key waited with no press settling";
    std::map<size_t, Where> where;
    for (const auto& [key, went] : world.delivered()) {
      where[key] = went.front();
    }
    return where;
  }

 private:
  struct Press {
    DeskFocus::Serial serial = 0;
    // Its index among the inputs.
    size_t input = 0;
    // Its index in `script_`.
    size_t step = 0;
    bool landed = false;
    // Not 0 for a press on the shell: it waits for an answer and an ack.
    uint64_t number = 0;
    bool answered = false;
    bool acked = false;
  };

  size_t Pick(size_t count) {
    return std::uniform_int_distribution<size_t>(0, count - 1)(random_);
  }

  std::string Window() { return windows_.at(Pick(windows_.size())); }

  std::ostream& Log() {
    trace_ << "\n  ";
    return trace_;
  }

  bool Settled(size_t press) const {
    return presses_[press].landed &&
           (presses_[press].number == 0 || presses_[press].acked);
  }

  // The input before which a line the owner applies at once falls: the oldest
  // press not yet settled, as the keys behind it still wait.
  size_t AtOnce() const {
    for (size_t press = 0; press < presses_.size(); ++press) {
      if (!Settled(press)) {
        return presses_[press].input;
      }
    }
    return inputs_;
  }

  void Line(Step step, size_t after, int phase = 2) {
    step.after = after;
    step.phase = phase;
    step.seq = lines_++;
    script_.push_back(std::move(step));
  }

  void StartPress() {
    size_t unsettled = 0;
    for (size_t press = 0; press < presses_.size(); ++press) {
      unsettled += Settled(press) ? 0 : 1;
    }
    if (unsettled >= 4) {
      return;
    }
    const size_t input = inputs_++;
    const DeskFocus::Serial serial = world_.owner().PressStarted();
    presses_.push_back(
        Press{.serial = serial, .input = input, .step = script_.size()});
    script_.push_back(Step{
        .kind = Step::Kind::kPress, .after = input + 1, .serial = serial});
    targeting_.push_back(presses_.size() - 1);
    Log() << "press " << serial << " starts";
  }

  void LandPress() {
    if (targeting_.empty()) {
      return;
    }
    const auto at = std::next(targeting_.begin(),
                              static_cast<long>(Pick(targeting_.size())));
    const size_t index = *at;
    targeting_.erase(at);
    Press& press = presses_[index];
    const Landed where = static_cast<Landed>(Pick(3));
    script_[press.step].where = where;
    Log() << "press " << press.serial << " lands on "
          << (where == Landed::kGuest   ? "a guest"
              : where == Landed::kShell ? "the shell"
                                        : "nothing");
    press.number = world_.Land(press.serial, where);
    press.landed = true;
    EXPECT_EQ(press.number != 0, where == Landed::kShell);
    if (press.number != 0) {
      answering_.push_back(index);
    }
  }

  // The shell's renderer answers its presses in order, or says nothing.
  bool AnswerPress() {
    for (size_t index : answering_) {
      Press& press = presses_[index];
      if (press.answered) {
        continue;
      }
      press.answered = true;
      std::optional<ShellAnswer> answer;
      switch (Pick(4)) {
        case 0:
          break;
        case 1:
          answer = ShellAnswer{.takes = false};
          break;
        case 2:
          answer = ShellAnswer{.takes = true};
          break;
        case 3:
          answer = ShellAnswer{.takes = true, .window = Window()};
          // An <app> pressed: the shell asks for its window too.
          requests_.push_back({answer->window, press.serial});
          break;
      }
      if (answer.has_value()) {
        world_.owner().PressAnswered(press.number, answer->takes,
                                     answer->window);
        script_[press.step].answer = answer;
        Log() << "the shell answers press " << press.serial
              << (answer->takes ? " takes \"" : " keeps \"") << answer->window
              << "\"";
      } else {
        Log() << "the shell says nothing of press " << press.serial;
      }
      return true;
    }
    return false;
  }

  // Acks come in any order.
  void AckPress() {
    std::vector<size_t> ready;
    for (size_t index : answering_) {
      if (presses_[index].answered && !presses_[index].acked) {
        ready.push_back(index);
      }
    }
    if (!ready.empty()) {
      Ack(ready[Pick(ready.size())]);
    }
  }

  void Ack(size_t index) {
    Press& press = presses_[index];
    press.answered = true;
    press.acked = true;
    Log() << "press " << press.serial << " is acked";
    world_.owner().PressAcked(press.number);
  }

  void DeliverRequest() {
    if (requests_.empty()) {
      return;
    }
    const auto [window, serial] = requests_.front();
    requests_.pop_front();
    // An ask for a press still settling is that press's own: it falls right
    // after it, before the lines that came while the press settled.
    size_t after = inputs_;
    int phase = 2;
    for (size_t index = 0; index < presses_.size(); ++index) {
      bool waits = false;
      for (size_t before = 0; before <= index; ++before) {
        waits = waits || !Settled(before);
      }
      if (presses_[index].serial == serial && waits) {
        after = presses_[index].input + 1;
        phase = 1;
      }
    }
    Line(Step{.kind = Step::Kind::kRequest, .window = window, .serial = serial},
         after, phase);
    Log() << "the shell asks for \"" << window << "\" at " << serial;
    world_.owner().Requested(window, serial);
  }

  void PressKey() {
    const uint32_t keycode = kA + static_cast<uint32_t>(Pick(3));
    if (held_.contains(keycode)) {
      return;
    }
    KeyEvent event{.kind = KeyEvent::Kind::kPress, .evdev = keycode};
    if (keycode == kA) {
      switch (Pick(4)) {
        case 0:
          event.held.alt = true;
          break;
        case 1:
          event.held.ctrl = true;
          break;
      }
    }
    held_[keycode] = keys_;
    Log() << "key " << keys_ << " presses " << keycode
          << (event.held.alt ? " with alt" : "")
          << (event.held.ctrl ? " with ctrl" : "");
    Key(event);
  }

  void ReleaseKey() {
    if (held_.empty()) {
      return;
    }
    auto held = std::next(held_.begin(), static_cast<long>(Pick(held_.size())));
    pressed_by_[keys_] = held->second;
    const KeyEvent event{.kind = KeyEvent::Kind::kRelease,
                         .evdev = held->first};
    Log() << "key " << keys_ << " releases " << held->first;
    held_.erase(held);
    Key(event);
  }

  void Key(const KeyEvent& event) {
    const size_t input = inputs_++;
    script_.push_back(Step{.kind = Step::Kind::kKey,
                           .after = input + 1,
                           .key = keys_,
                           .event = event});
    world_.Type(keys_++, event);
    script_.back().serial = DeskSerial::Current();
  }

  // The compositor moved its keyboard on its own: a window opened.
  void CompositorFocused() {
    const std::string window = Window();
    // The words the compositor already said come first. Then a move to a
    // window the owner sent and heard no word of is, to the owner, the word of
    // its send: the compositor tells of a change once.
    if (!late_reads_) {
      while (world_.Echo()) {
      }
    }
    while (world_.Said()) {
    }
    const bool news = !world_.Owed(window);
    if (!world_.CompositorMoves(window)) {
      return;
    }
    compositor_lines_.push_back(script_.size());
    Line(Step{.kind = Step::Kind::kCompositorFocused,
              .window = window,
              .dropped = !news},
         inputs_);
    Log() << "the compositor focuses \"" << window << "\"";
  }

  // A compositor focus of `window` that still waits behind a press.
  void DropWaitingFocus(const std::string& window) {
    for (size_t index : compositor_lines_) {
      Step& line = script_[index];
      if (line.window == window && AtOnce() < line.after) {
        line.dropped = true;
      }
    }
  }

  void WindowLine() {
    const std::string window = Window();
    if (window.empty()) {
      return;
    }
    switch (Pick(3)) {
      case 0:
        DropWaitingFocus(window);
        Line(Step{.kind = Step::Kind::kClosed, .window = window}, AtOnce());
        Log() << window << " closes";
        world_.Close(window);
        // Its place goes to a new window: an id is never reused.
        *std::ranges::find(windows_, window) += "+";
        break;
      case 1:
        DropWaitingFocus(window);
        Line(Step{.kind = Step::Kind::kLeftPage, .window = window}, AtOnce());
        Log() << window << " leaves the page";
        world_.owner().LeftPage(window);
        break;
      case 2: {
        const bool inhibits = Pick(2) == 0;
        Line(Step{.kind = Step::Kind::kInhibits,
                  .window = window,
                  .flag = inhibits},
             AtOnce());
        Log() << window << (inhibits ? " inhibits" : " lets go");
        world_.owner().Inhibits(window, inhibits);
        break;
      }
    }
  }

  void Rare() {
    if (Pick(2) == 0) {
      locked_ = !locked_;
      Line(Step{.kind = Step::Kind::kLock, .flag = locked_}, AtOnce());
      Log() << (locked_ ? "the desk locks" : "the desk opens");
      world_.CompositorMoved();
      world_.Lock(locked_);
      return;
    }
    // The shell's renderer went away: its presses settle unanswered.
    Log() << "the shell's renderer goes away";
    for (size_t index : answering_) {
      presses_[index].answered = true;
      presses_[index].acked = true;
    }
    world_.owner().AnswersGone();
  }

  std::mt19937_64 random_;
  const bool late_reads_;
  std::ostringstream trace_;
  mutable std::ostringstream replay_trace_;
  std::array<std::string, 3> windows_ = {"", "term", "foot"};
  World world_;
  std::vector<Step> script_;
  // The compositor's own moves, by index in `script_`.
  std::vector<size_t> compositor_lines_;
  std::vector<Press> presses_;
  std::deque<size_t> targeting_;
  // The presses on the shell, in press order.
  std::vector<size_t> answering_;
  // The shell's asks on their way: the window, and the serial.
  std::deque<std::pair<std::string, DeskFocus::Serial>> requests_;
  // The keys held down, by keycode: the key that pressed it.
  std::map<uint32_t, size_t> held_;
  // Each release, and the key that pressed it.
  std::map<size_t, size_t> pressed_by_;
  size_t inputs_ = 0;
  size_t keys_ = 0;
  size_t lines_ = 0;
  bool locked_ = false;
};

constexpr uint64_t kRuns = 3000;
constexpr int kActs = 120;

void Play(Interleaving& run) {
  for (int act = 0; act < kActs; ++act) {
    run.Act();
  }
  run.Flush();
}

// However late each press, answer, ack and line comes, every key goes where
// it would have gone had nothing come late.
TEST(DeskFocusInterleavingTest, AKeyGoesWhereNoDelayWouldSendIt) {
  for (uint64_t seed = 1; seed <= kRuns; ++seed) {
    Interleaving run(seed, /*late_reads=*/false);
    Play(run);
    const std::map<size_t, Where> expected = run.Replay();
    for (const auto& [key, went] : run.world().delivered()) {
      auto want = expected.find(key);
      ASSERT_NE(want, expected.end());
      EXPECT_EQ(went.front(), want->second) << "key " << key;
    }
    if (testing::Test::HasFailure()) {
      ADD_FAILURE() << "seed " << seed << ":" << run.Trace();
      return;
    }
  }
}

TEST(DeskFocusInterleavingTest, NoKeyIsLostOrSentTwice) {
  for (uint64_t seed = 1; seed <= kRuns; ++seed) {
    Interleaving run(seed);
    Play(run);
    for (size_t key = 0; key < run.keys(); ++key) {
      auto went = run.world().delivered().find(key);
      EXPECT_TRUE(went != run.world().delivered().end() &&
                  went->second.size() == 1)
          << "key " << key;
    }
    EXPECT_TRUE(std::ranges::is_sorted(run.world().delivery_order()))
        << "the keys went out of order";
    if (testing::Test::HasFailure()) {
      ADD_FAILURE() << "seed " << seed << ":" << run.Trace();
      return;
    }
  }
}

TEST(DeskFocusInterleavingTest, AReleaseGoesWhereItsPressWent) {
  for (uint64_t seed = 1; seed <= kRuns; ++seed) {
    Interleaving run(seed);
    Play(run);
    const auto& delivered = run.world().delivered();
    for (const auto& [release, press] : run.pressed_by()) {
      const Where down = delivered.at(press).front();
      const Where up = delivered.at(release).front();
      if (down.to == Where::To::kWindow || down.to == Where::To::kTaken) {
        EXPECT_EQ(up, down) << "key " << release;
      } else {
        EXPECT_NE(up.to, Where::To::kWindow) << "key " << release;
      }
    }
    if (testing::Test::HasFailure()) {
      ADD_FAILURE() << "seed " << seed << ":" << run.Trace();
      return;
    }
  }
}

TEST(DeskFocusInterleavingTest, ALockedDeskSendsNoKeyToAWindow) {
  for (uint64_t seed = 1; seed <= kRuns; ++seed) {
    Interleaving run(seed);
    Play(run);
    EXPECT_EQ(run.world().locked_sends(), std::vector<std::string>());
    if (testing::Test::HasFailure()) {
      ADD_FAILURE() << "seed " << seed << ":" << run.Trace();
      return;
    }
  }
}

// The owner alone tells the compositor whose the keyboard is, and only news:
// a press on an <app> and the shell's ask for its window are one move.
TEST(DeskFocusInterleavingTest, TheCompositorHearsNoMoveTwice) {
  for (uint64_t seed = 1; seed <= kRuns; ++seed) {
    Interleaving run(seed);
    Play(run);
    EXPECT_EQ(run.world().told_twice(), 0);
    if (testing::Test::HasFailure()) {
      ADD_FAILURE() << "seed " << seed << ":" << run.Trace();
      return;
    }
  }
}

TEST(DeskFocusOwnerTest, APressOnAnAppTellsTheCompositorOnce) {
  World world;
  const DeskFocus::Serial press = world.owner().PressStarted();
  const uint64_t number = world.Land(press, Landed::kShell);
  world.owner().PressAnswered(number, /*takes=*/true, "term");
  // The <app>'s own ask, and the shell's from its `focusrequested` handler.
  world.owner().Requested("term", press);
  world.owner().Requested("term", press);
  world.owner().PressAcked(number);
  EXPECT_EQ(world.told(), std::vector<std::string>({"term"}));
}

// A press on the background with the release granted answers that it takes
// the keys to the shell, and the shell asks for them too.
TEST(DeskFocusOwnerTest, AReleasingPressTellsTheCompositorOnce) {
  World world;
  world.owner().Requested("term", 0);
  const DeskFocus::Serial press = world.owner().PressStarted();
  const uint64_t number = world.Land(press, Landed::kShell);
  world.owner().PressAnswered(number, /*takes=*/true, "");
  world.owner().Requested("", press);
  world.owner().PressAcked(number);
  EXPECT_EQ(world.told(), std::vector<std::string>({"term", ""}));
}

// A window the compositor focused while a press settled has the keyboard
// once that line's turn comes: the owner takes nothing from it before then.
TEST(DeskFocusOwnerTest, ACompositorFocusThatWaitsIsNotUndone) {
  World world;
  const DeskFocus::Serial press = world.owner().PressStarted();
  const uint64_t number = world.Land(press, Landed::kShell);
  world.owner().CompositorFocused("term");
  world.owner().PressAnswered(number, /*takes=*/false, "");
  world.owner().PressAcked(number);
  EXPECT_EQ(world.told(), std::vector<std::string>());
}

// The compositor tells every page of each move of its keyboard, the owner's
// own too. Word of a move the owner sent is no move: a click into a field
// after it keeps the keys on the page.
TEST(DeskFocusOwnerTest, WordOfTheOwnersOwnMoveMovesNothing) {
  World world;
  world.owner().Requested("term", 0);
  const DeskFocus::Serial press = world.owner().PressStarted();
  const uint64_t number = world.Land(press, Landed::kShell);
  world.owner().PressAnswered(number, /*takes=*/true, "");
  world.owner().PressAcked(number);
  ASSERT_EQ(world.told(), std::vector<std::string>({"term", ""}));
  ASSERT_TRUE(world.Echo());
  world.Type(0, KeyEvent{.kind = KeyEvent::Kind::kPress, .evdev = kA + 1});
  ASSERT_TRUE(world.Echo());
  EXPECT_EQ(world.delivered().at(0).front(), Where{.to = Where::To::kShell});
  EXPECT_EQ(world.told(), std::vector<std::string>({"term", ""}));
}

// The compositor keeps no keyboard on a window the desk locked away from.
TEST(DeskFocusOwnerTest, ALockTakesTheCompositorsKeyboardFromAWindow) {
  World world;
  world.owner().Requested("term", 0);
  world.Lock(true);
  EXPECT_EQ(world.told(), std::vector<std::string>({"term", ""}));
}

// A chord held behind a press goes to the shell with its own serial, not with
// that of a press numbered after it.
TEST(DeskFocusOwnerTest, AHeldChordCarriesItsOwnSerial) {
  World world;
  world.owner().Requested("term", 0);
  const DeskFocus::Serial press = world.owner().PressStarted();
  world.Type(0, KeyEvent{.kind = KeyEvent::Kind::kPress,
                         .evdev = kA,
                         .held = Modifiers{.ctrl = true}});
  const DeskFocus::Serial chord = DeskSerial::Current();
  world.owner().PressStarted();
  world.Land(press, Landed::kNowhere);
  ASSERT_EQ(world.delivered().at(0).front(), Where{.to = Where::To::kTaken});
  EXPECT_EQ(world.chord_serials(), std::vector<DeskFocus::Serial>({chord}));
}

// Content hands a press to its widget after PressLanded returns. A key the
// press released goes after that, so it cannot reach the renderer first.
TEST(DeskFocusOwnerTest, AKeyAPressReleasesGoesOnceThePressWent) {
  World world;
  const DeskFocus::Serial press = world.owner().PressStarted();
  world.Type(0, KeyEvent{.kind = KeyEvent::Kind::kPress, .evdev = kA + 1});
  world.owner().PressLanded(press, Landed::kGuest, base::DoNothing());
  EXPECT_TRUE(world.delivered().empty());
  world.owner().PressFinished();
  EXPECT_EQ(world.delivered().size(), 1u);
}

// Aura's focus left the shell's page, for a dialog or another top-level
// window: the release of a key held for a window never reaches the owner, so
// the window would repeat it. The owner lets go of it at once.
TEST(DeskFocusOwnerTest, AKeyHeldForAWindowComesUpWhenThePageLosesFocus) {
  World world;
  world.owner().Requested("term", 0);
  world.Type(0, KeyEvent{.kind = KeyEvent::Kind::kPress, .evdev = kA + 1});
  ASSERT_EQ(world.delivered().at(0).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
  world.owner().FocusLeft();
  EXPECT_EQ(world.released(),
            (std::vector<std::pair<std::string, uint32_t>>{{"term", kA + 1}}));
}

// A key still held behind a press when the page lost focus goes to its window
// once the press settles, and comes up at once: its release went elsewhere.
TEST(DeskFocusOwnerTest, AKeyHeldBehindAPressComesUpAfterThePageLostFocus) {
  World world;
  world.owner().Requested("term", 0);
  const DeskFocus::Serial press = world.owner().PressStarted();
  world.Type(0, KeyEvent{.kind = KeyEvent::Kind::kPress, .evdev = kA + 1});
  world.owner().FocusLeft();
  EXPECT_EQ(world.released(),
            (std::vector<std::pair<std::string, uint32_t>>()));
  world.Land(press, Landed::kNowhere);
  EXPECT_EQ(world.delivered().at(0).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
  EXPECT_EQ(world.released(),
            (std::vector<std::pair<std::string, uint32_t>>{{"term", kA + 1}}));
}

// A new compositor numbers its windows afresh, so a window that closed with
// the old one can be a new window.
TEST(DeskFocusOwnerTest, ANewCompositorsWindowGetsTheKeys) {
  World world;
  world.Close("term");
  world.owner().CompositorReplaced();
  world.owner().Requested("term", 0);
  EXPECT_EQ(world.told(), std::vector<std::string>({"term"}));
}

// A page that binds a new channel hears again whether the keys' window
// inhibits, since its new channel starts knowing nothing.
TEST(DeskFocusOwnerTest, ANewChannelHearsWhetherTheKeysWindowInhibits) {
  World world;
  world.owner().Inhibits("term", true);
  world.owner().Requested("term", 0);
  world.owner().ChannelBound();
  EXPECT_EQ(world.inhibits(), std::vector<bool>({true, true}));
}

// The compositor moved on its own between a send and the word of it: the word
// of the send is where its keyboard is, and the compositor hears again where
// the desk gave the keys.
TEST(DeskFocusOwnerTest, TheCompositorHearsAgainWhenItsOwnMoveOvertookASend) {
  World world;
  world.owner().Requested("term", 0);
  ASSERT_TRUE(world.Echo());
  const DeskFocus::Serial press = world.owner().PressStarted();
  const uint64_t number = world.Land(press, Landed::kShell);
  world.owner().PressAnswered(number, /*takes=*/true, "");
  world.owner().PressAcked(number);
  // Before the compositor reads focus_chrome, a window maps and takes its
  // keyboard; then it applies focus_chrome and says so.
  world.owner().CompositorFocused("foot");
  world.owner().CompositorFocused("");
  EXPECT_EQ(world.told(), std::vector<std::string>({"term", "", "foot"}));
}

// Gestures and modifier taps follow the window the owner gives the keys, as
// chords do: the channel hears whether that window inhibits as it changes.
TEST(DeskFocusOwnerTest, TheChannelHearsWhetherTheKeysWindowInhibits) {
  World world;
  world.owner().Inhibits("term", true);
  EXPECT_EQ(world.inhibits(), std::vector<bool>());
  world.owner().Requested("term", 0);
  EXPECT_EQ(world.inhibits(), std::vector<bool>({true}));
  const DeskFocus::Serial press = world.owner().PressStarted();
  const uint64_t number = world.Land(press, Landed::kShell);
  world.owner().PressAnswered(number, /*takes=*/true, "");
  world.owner().PressAcked(number);
  EXPECT_EQ(world.inhibits(), std::vector<bool>({true, false}));
  world.owner().Requested("term", press);
  world.owner().Inhibits("term", false);
  EXPECT_EQ(world.inhibits(), std::vector<bool>({true, false, true, false}));
}

// The compositor says where its keyboard is as a page binds, and that word can
// come while a press settles. Where the keyboard already is moves nothing: the
// press gives its window the keys.
TEST(DeskFocusOwnerTest, WordOfWhereTheKeyboardAlreadyIsMovesNothing) {
  World world;
  const DeskFocus::Serial press = world.owner().PressStarted();
  const uint64_t number = world.Land(press, Landed::kShell);
  world.owner().CompositorFocused("");
  world.owner().PressAnswered(number, /*takes=*/true, "term");
  world.owner().PressAcked(number);
  EXPECT_EQ(world.told(), std::vector<std::string>({"term"}));
  world.Type(0, KeyEvent{.kind = KeyEvent::Kind::kPress, .evdev = kA + 1});
  EXPECT_EQ(world.delivered().at(0).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
}

// A shell that does not answer a press in time holds no key longer: the press
// settles as one that keeps the focus, and its late answer changes nothing.
TEST(DeskFocusOwnerTest, AnOverduePressKeepsTheFocusAndLetsTheKeysGo) {
  World world;
  world.owner().Requested("term", 0);
  const DeskFocus::Serial press = world.owner().PressStarted();
  const uint64_t number = world.Land(press, Landed::kShell);
  world.Type(0, KeyEvent{.kind = KeyEvent::Kind::kPress, .evdev = kA + 1});
  EXPECT_TRUE(world.delivered().empty());
  world.owner().PressOverdue(number);
  EXPECT_EQ(world.delivered().at(0).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
  world.owner().PressAnswered(number, /*takes=*/true, "");
  world.owner().PressAcked(number);
  EXPECT_EQ(world.told(), std::vector<std::string>({"term"}));
}

// A wheel the browser still holds for the shell goes to a window before the
// key typed after it, so the key waits for it. A key after that waits behind
// the first, and a press after them moves the focus only once they went.
TEST(DeskFocusOwnerTest, AKeyWaitsForTheShellsInputBeforeIt) {
  World world;
  world.owner().Requested("term", 0);
  world.HoldInput(true);
  world.Type(0, KeyEvent{.kind = KeyEvent::Kind::kPress, .evdev = kA + 1});
  world.HoldInput(true);
  world.Type(1, KeyEvent{.kind = KeyEvent::Kind::kRelease, .evdev = kA + 1});
  world.owner().Requested("files", 0);
  EXPECT_TRUE(world.delivered().empty());
  EXPECT_EQ(world.told(), std::vector<std::string>({"term"}));
  world.HoldInput(false);
  EXPECT_EQ(world.delivery_order(), std::vector<size_t>({0, 1}));
  EXPECT_EQ(world.delivered().at(1).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
  EXPECT_EQ(world.told(), std::vector<std::string>({"term", "files"}));
}

// A key a press held goes once the press settles and the input before it was
// sent, in that order.
TEST(DeskFocusOwnerTest, AKeyAPressHeldWaitsForTheInputBeforeIt) {
  World world;
  world.owner().Requested("term", 0);
  const DeskFocus::Serial press = world.owner().PressStarted();
  const uint64_t number = world.Land(press, Landed::kShell);
  world.Type(0, KeyEvent{.kind = KeyEvent::Kind::kPress, .evdev = kA + 1});
  world.HoldInput(true);
  world.owner().PressAnswered(number, /*takes=*/false, "");
  world.owner().PressAcked(number);
  EXPECT_TRUE(world.delivered().empty());
  world.HoldInput(false);
  EXPECT_EQ(world.delivered().at(0).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
}

constexpr KeyEvent kCtrlA{.kind = KeyEvent::Kind::kPress,
                          .evdev = kA,
                          .held = Modifiers{.ctrl = true}};
constexpr KeyEvent kB{.kind = KeyEvent::Kind::kPress, .evdev = kA + 1};

// Meta+2 in a window and a key typed at once: the key waits until the shell
// handled the chord, and goes where the shell's ask sent the keys.
TEST(DeskFocusOwnerTest, TheKeysAfterAChordGoWhereTheShellsAnswerSendsThem) {
  World world;
  world.AnswerChords();
  world.owner().Requested("term", 0);
  world.Type(0, kCtrlA);
  ASSERT_EQ(world.delivered().at(0).front(), Where{.to = Where::To::kTaken});
  ASSERT_EQ(world.claimed().size(), 1u);
  EXPECT_EQ(world.claimed(), world.chord_serials());
  world.Type(1, kB);
  world.owner().Requested("files", world.claimed()[0]);
  EXPECT_FALSE(world.delivered().contains(1));
  world.owner().EventHandled(world.claimed()[0]);
  EXPECT_EQ(world.delivered().at(1).front(),
            (Where{.to = Where::To::kWindow, .window = "files"}));
  EXPECT_EQ(world.told(), std::vector<std::string>({"term", "files"}));
}

// A key the owner held for the shell's input when the chord before it went
// waits for the chord's answer too.
TEST(DeskFocusOwnerTest, AKeyHeldForInputWaitsForTheChordBeforeIt) {
  World world;
  world.AnswerChords();
  world.owner().Requested("term", 0);
  world.HoldInput(true);
  world.Type(0, kCtrlA);
  world.Type(1, kB);
  world.HoldInput(false);
  ASSERT_EQ(world.claimed().size(), 1u);
  EXPECT_FALSE(world.delivered().contains(1));
  world.owner().Requested("", world.claimed()[0]);
  world.owner().EventHandled(world.claimed()[0]);
  EXPECT_EQ(world.delivered().at(1).front(), Where{.to = Where::To::kShell});
}

// A shell that does not handle a chord in time holds no key longer.
TEST(DeskFocusOwnerTest, AnOverdueChordLetsTheKeysGo) {
  World world;
  world.AnswerChords();
  world.owner().Requested("term", 0);
  world.Type(0, kCtrlA);
  world.Type(1, kB);
  ASSERT_EQ(world.claimed().size(), 1u);
  EXPECT_FALSE(world.delivered().contains(1));
  world.owner().EventOverdue(world.claimed()[0]);
  EXPECT_EQ(world.delivered().at(1).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
  world.owner().EventOverdue(world.claimed()[0]);
  world.owner().EventHandled(world.claimed()[0]);
  EXPECT_EQ(world.delivered().at(1).size(), 1u);
}

// A page has the keys by a press, and a window opens after it: the shell's
// ask for the window answers its opening, which is newer than the press, and
// the key typed after it goes there.
TEST(DeskFocusOwnerTest, AWindowThatOpensAfterAPressGetsTheKeys) {
  World world;
  const DeskFocus::Serial press = world.owner().PressStarted();
  world.Land(press, Landed::kGuest);
  const DeskFocus::Serial opened = DeskSerial::Next();
  world.owner().ShellEvent(opened);
  world.Type(0, kB);
  EXPECT_TRUE(world.delivered().empty());
  world.owner().Requested("term", opened);
  world.owner().EventHandled(opened);
  EXPECT_EQ(world.delivered().at(0).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
  EXPECT_EQ(world.told(), std::vector<std::string>({"term"}));
}

// A key for the shell's own document can be a chord its listener answers by
// moving the focus: the key after it waits for the shell's renderer to have
// handled it, and goes where the shell's ask sent the keys.
TEST(DeskFocusOwnerTest, AKeyAfterAShellKeyGoesWhereTheShellSendsTheKeys) {
  World world;
  world.HoldShellMarks();
  world.Type(0, kB);
  ASSERT_EQ(world.delivered().at(0).front(), Where{.to = Where::To::kShell});
  ASSERT_EQ(world.shell_keys().size(), 1u);
  world.Type(1, kB);
  EXPECT_FALSE(world.delivered().contains(1));
  world.owner().Requested("term", world.shell_keys()[0]);
  EXPECT_FALSE(world.delivered().contains(1));
  world.owner().EventHandled(world.shell_keys()[0]);
  EXPECT_EQ(world.delivered().at(1).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
}

// A page has the keys by a press, and the shell blurs it for a workspace
// switch before its ask arrives. The shell's document hears the next key,
// which may be its next chord: the key after it waits, and goes where the
// shell's answer sends the keys.
TEST(DeskFocusOwnerTest, AKeyAfterTheShellBlurredAPageWaitsForTheShell) {
  World world;
  world.HoldShellMarks();
  const DeskFocus::Serial press = world.owner().PressStarted();
  world.Land(press, Landed::kGuest);
  world.ShellTakesFocus();
  world.Type(0, kB);
  ASSERT_EQ(world.delivered().at(0).front(), Where{.to = Where::To::kShell});
  ASSERT_EQ(world.shell_keys().size(), 1u);
  world.Type(1, kB);
  EXPECT_FALSE(world.delivered().contains(1));
  world.owner().Requested("term", world.shell_keys()[0]);
  world.owner().EventHandled(world.shell_keys()[0]);
  EXPECT_EQ(world.delivered().at(1).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
}

// A click in a page, then a hover over `term` makes the shell ask for it, and
// a key is typed at once. The key waits until the shell says it handled the
// hover, and goes where the hover's ask sent the keys.
TEST(DeskFocusOwnerTest, AKeyAfterAHoverGoesWhereTheHoversAskSendsTheKeys) {
  World world;
  world.HoldShellMarks();
  world.PointerOnShell();
  world.Type(0, kB);
  EXPECT_FALSE(world.delivered().contains(0));
  ASSERT_EQ(world.shell_keys().size(), 1u);
  world.owner().Requested("term", 0);
  EXPECT_FALSE(world.delivered().contains(0));
  world.owner().EventHandled(world.shell_keys()[0]);
  EXPECT_EQ(world.delivered().at(0).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
}

// The hover's input is not yet acknowledged when the key comes, and the
// hover's ask reaches the owner before the shell's mark: the key goes where
// the ask sent the keys, after the input before it.
TEST(DeskFocusOwnerTest, AKeyTypedBeforeTheHoverIsAckedGoesWhereItsAskSends) {
  World world;
  world.HoldShellMarks();
  world.PointerOnShell();
  world.HoldInput(true);
  world.Type(0, kB);
  world.owner().Requested("term", 0);
  world.HoldInput(false);
  ASSERT_EQ(world.shell_keys().size(), 1u);
  EXPECT_FALSE(world.delivered().contains(0));
  world.owner().EventHandled(world.shell_keys()[0]);
  EXPECT_EQ(world.delivered().at(0).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
}

// With marks said at once, a key after the shell's pointer input goes where
// the keys are.
TEST(DeskFocusOwnerTest, AKeyAfterTheShellsInputGoesOnceMarked) {
  World world;
  world.owner().Requested("term", 0);
  world.PointerOnShell();
  world.Type(0, kB);
  EXPECT_EQ(world.delivered().at(0).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
}

// A key for a window or a page goes as it did: the shell's document does not
// hear it.
TEST(DeskFocusOwnerTest, AKeyForAWindowOrAPageIsNoShellKey) {
  World world;
  world.HoldShellMarks();
  world.owner().Requested("term", 0);
  world.Type(0, kB);
  const DeskFocus::Serial press = world.owner().PressStarted();
  world.Land(press, Landed::kGuest);
  world.Type(1, kB);
  EXPECT_TRUE(world.shell_keys().empty());
  EXPECT_EQ(world.delivered().at(1).front(), Where{.to = Where::To::kGuest});
}

// A key goes down in the shell's document, the shell gives a page the keys,
// and the key comes up: the page hears no release of a press it never had.
TEST(DeskFocusOwnerTest, AReleaseGoesOnlyToTheDocumentThatHeardThePress) {
  World world;
  world.Type(0, kB);
  ASSERT_EQ(world.delivered().at(0).front(), Where{.to = Where::To::kShell});
  const DeskFocus::Serial press = world.owner().PressStarted();
  world.Land(press, Landed::kGuest);
  world.Type(1, KeyEvent{.kind = KeyEvent::Kind::kRelease, .evdev = kA + 1});
  EXPECT_EQ(world.delivered().at(1).front(), Where{.to = Where::To::kTaken});
  world.Type(2, kB);
  world.Type(3, KeyEvent{.kind = KeyEvent::Kind::kRelease, .evdev = kA + 1});
  EXPECT_EQ(world.delivered().at(3).front(), Where{.to = Where::To::kGuest});
}

// A key held in a window repeats on as the person clicks a page: the page
// hears no repeat of a press it never had, and the window hears the release.
TEST(DeskFocusOwnerTest, ARepeatGoesOnlyWhereThePressWent) {
  World world;
  world.owner().Requested("term", 0);
  world.Type(0, kB);
  ASSERT_EQ(world.delivered().at(0).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
  const DeskFocus::Serial press = world.owner().PressStarted();
  world.Land(press, Landed::kGuest);
  world.Type(1, KeyEvent{.kind = KeyEvent::Kind::kPress,
                         .evdev = kA + 1,
                         .repeat = true});
  EXPECT_EQ(world.delivered().at(1).front(), Where{.to = Where::To::kTaken});
  world.Type(2, KeyEvent{.kind = KeyEvent::Kind::kRelease, .evdev = kA + 1});
  EXPECT_EQ(world.delivered().at(2).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
  world.Type(3, kB);
  world.Type(4, KeyEvent{.kind = KeyEvent::Kind::kPress,
                         .evdev = kA + 1,
                         .repeat = true});
  EXPECT_EQ(world.delivered().at(4).front(), Where{.to = Where::To::kGuest});
}

// A key held in a window as the person clicks a page: the click takes Aura's
// focus from the shell, which lets go of the window's key, and the release
// that still comes reaches no page, which never heard the press.
TEST(DeskFocusOwnerTest, AReleaseLetGoForAWindowReachesNoPage) {
  World world;
  world.owner().Requested("term", 0);
  world.Type(0, kB);
  ASSERT_EQ(world.delivered().at(0).front(),
            (Where{.to = Where::To::kWindow, .window = "term"}));
  const DeskFocus::Serial press = world.owner().PressStarted();
  world.Land(press, Landed::kGuest);
  world.owner().FocusLeft();
  ASSERT_EQ(world.released(),
            (std::vector<std::pair<std::string, uint32_t>>{{"term", kA + 1}}));
  world.Type(1, KeyEvent{.kind = KeyEvent::Kind::kRelease, .evdev = kA + 1});
  EXPECT_EQ(world.delivered().at(1).front(), Where{.to = Where::To::kTaken});
}

// A shell renderer that went away handles no event: the keys go.
TEST(DeskFocusOwnerTest, TheKeysAfterAnEventGoWhenTheShellIsGone) {
  World world;
  const DeskFocus::Serial opened = DeskSerial::Next();
  world.owner().ShellEvent(opened);
  world.Type(0, kB);
  EXPECT_TRUE(world.delivered().empty());
  world.owner().AnswersGone();
  EXPECT_EQ(world.delivered().at(0).front(), Where{.to = Where::To::kShell});
}

// However late the compositor reads the owner's sends, and whatever it moves
// on its own meanwhile, the two agree on whose the keyboard is once all is
// said.
TEST(DeskFocusInterleavingTest, TheOwnerAndTheCompositorAgreeOnceQuiet) {
  for (uint64_t seed = 1; seed <= kRuns; ++seed) {
    Interleaving run(seed);
    Play(run);
    EXPECT_EQ(run.world().compositor_focus(),
              run.world().owner().KeyWindow());
    if (testing::Test::HasFailure()) {
      ADD_FAILURE() << "seed " << seed << ":" << run.Trace();
      return;
    }
  }
}

// The runs above are worth something only if keys do wait.
TEST(DeskFocusInterleavingTest, KeysWaitInTheRuns) {
  int waited = 0;
  for (uint64_t seed = 1; seed <= 100; ++seed) {
    Interleaving run(seed);
    Play(run);
    waited += run.world().waited();
  }
  EXPECT_GT(waited, 100);
}

}  // namespace
}  // namespace domicile
