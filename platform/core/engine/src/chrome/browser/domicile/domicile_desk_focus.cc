// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_desk_focus.h"

#include <algorithm>
#include <deque>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "base/check.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/logging.h"
#include "base/memory/raw_ptr.h"
#include "base/task/bind_post_task.h"
#include "components/domicile/browser/control_channel.h"
#include "components/domicile/browser/desk_focus.h"
#include "components/domicile/browser/desk_lock.h"
#include "components/domicile/browser/desk_serial.h"
#include "components/domicile/browser/shortcut_registry.h"
#include "components/domicile/browser/window_keys.h"
#include "components/domicile/browser/window_left_page.h"
#include "components/input/native_web_keyboard_event.h"
#include "content/public/browser/browser_task_traits.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/domicile_focus_owner.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "third_party/blink/public/common/input/web_input_event.h"
#include "ui/events/keycodes/dom/dom_key.h"
#include "ui/events/keycodes/dom/keycode_converter.h"

namespace domicile {
namespace {

class ShellPageFocus : public content::DomicileFocusOwner,
                       public content::WebContentsObserver {
 public:
  explicit ShellPageFocus(content::WebContents* page)
      : content::WebContentsObserver(page), page_(page) {
    locked_ = DeskLock::IsLocked();
    desk_.SetLocked(locked_);
  }

  void SetLocked(bool locked) {
    locked_ = locked;
    desk_.SetLocked(locked);
    if (locked) {
      content::FocusDomicileShellPage(page_);
    }
  }

  // What the shell's channel heard. The shell's asks wait here for the owner
  // to decide; the compositor already knows the rest.
  void Hear(const DeskFocusLine& line) {
    switch (line.kind) {
      case DeskFocusLine::Kind::kRequested:
        Settle(desk_.Request(line.window, line.serial));
        break;
      case DeskFocusLine::Kind::kCompositorFocused:
        desk_.CompositorFocused(line.window);
        compositor_window_ = line.window;
        break;
      case DeskFocusLine::Kind::kClosed:
        desk_.WindowClosed(line.window);
        inhibiting_.erase(line.window);
        if (compositor_window_ == line.window) {
          compositor_window_.clear();
        }
        break;
      case DeskFocusLine::Kind::kInhibits:
        if (line.inhibits) {
          inhibiting_.insert(line.window);
        } else {
          inhibiting_.erase(line.window);
        }
        break;
    }
  }

  // The shell's page shows `window` nowhere any more: a switch of workspace,
  // or a closed window's <app> taken off.
  void LeftPage(const std::string& window) {
    desk_.WindowLeftPage(window);
    TellCompositor();
  }

  // content::DomicileFocusOwner:
  void PressStarted() override {
    const DeskFocus::Serial serial = desk_.PressStarted();
    targeting_.push_back(serial);
    DeskSerial::Set(serial);
  }

  uint64_t PressLanded(content::WebContents* landed,
                       base::OnceClosure focus) override {
    const DeskFocus::Landed where =
        landed == nullptr ? DeskFocus::Landed::kNowhere
        : landed == page_ ? DeskFocus::Landed::kShell
                          : DeskFocus::Landed::kGuest;
    focuses_.push_back(std::move(focus));
    CHECK(!targeting_.empty());
    const DeskFocus::Serial serial = targeting_.front();
    targeting_.pop_front();
    // The shell's renderer reads the number as the press's serial, and asks
    // for the keys with it.
    uint64_t number = 0;
    if (where == DeskFocus::Landed::kShell) {
      number = serial;
      answering_.push_back(number);
    }
    landing_ = true;
    Settle(desk_.PressLanded(where));
    landing_ = false;
    return number;
  }

  void PressFinished() override {
    std::vector<DeskFocus::KeyId> released = std::move(after_landing_);
    after_landing_.clear();
    Send(released);
  }

  void PressAnswered(uint64_t press,
                     bool takes,
                     const std::string& window) override {
    // Only the shell's own renderer answers, and only for a press on it.
    if (std::ranges::find(answering_, press) == answering_.end()) {
      return;
    }
    answers_[press] = DeskFocus::ShellAnswer{.takes = takes, .window = window};
  }

  void PressAcked(uint64_t press) override {
    if (std::ranges::find(answering_, press) == answering_.end()) {
      return;
    }
    acked_.insert(press);
    // A mouse press and a touch can be acknowledged out of order; they settle
    // in the order they were pressed.
    while (!answering_.empty() && acked_.contains(answering_.front())) {
      const uint64_t number = answering_.front();
      answering_.pop_front();
      acked_.erase(number);
      DeskFocus::ShellAnswer answer;
      if (auto found = answers_.find(number); found != answers_.end()) {
        answer = std::move(found->second);
        answers_.erase(found);
      }
      Settle(desk_.PressAnswered(std::move(answer)));
    }
  }

  bool KeyMustWait() override {
    const DeskFocus::KeyId key = desk_.Stamp();
    DeskSerial::Set(key);
    if (desk_.Key(key)) {
      return false;
    }
    waiting_key_ = key;
    return true;
  }

  void HoldKey(base::OnceClosure send) override {
    CHECK(waiting_key_.has_value());
    held_.emplace(*waiting_key_, std::move(send));
    waiting_key_.reset();
  }

  bool TakeKey(const input::NativeWebKeyboardEvent& event) override {
    using Type = blink::WebInputEvent::Type;
    // A character follows its raw press at once, and goes where it went.
    if (event.GetType() == Type::kChar) {
      return char_taken_;
    }
    const bool pressed = event.GetType() == Type::kRawKeyDown ||
                         event.GetType() == Type::kKeyDown;
    // Zero is no evdev code: no window can hear the key.
    const int evdev = ui::KeycodeConverter::DomCodeToEvdevCode(
        static_cast<ui::DomCode>(event.dom_code));
    if (evdev == 0) {
      if (pressed) {
        char_taken_ = false;
      }
      return false;
    }
    const int modifiers = event.GetModifiers();
    const Modifiers held{
        (modifiers & blink::WebInputEvent::kAltKey) != 0,
        (modifiers & blink::WebInputEvent::kControlKey) != 0,
        (modifiers & blink::WebInputEvent::kShiftKey) != 0,
        (modifiers & blink::WebInputEvent::kMetaKey) != 0,
    };
    const Chord chord{static_cast<uint32_t>(evdev), held.alt, held.ctrl,
                      held.shift, held.meta};
    const WindowKeys::Key key{
        .keycode = static_cast<uint32_t>(evdev),
        .pressed = pressed,
        .repeat = (modifiers & blink::WebInputEvent::kIsAutoRepeat) != 0,
        .modifier = ui::KeycodeConverter::IsDomKeyForModifier(
            ui::DomKey(event.dom_key)),
    };
    const std::string window = desk_.KeyWindow();
    // The compositor drops a key sent for a client while the desk is locked,
    // so the lock screen keeps the keys. A window should not have the
    // keyboard there at all, so say so.
    if (locked_ && pressed && !compositor_window_.empty()) {
      LOG(ERROR) << "domicile: the desk is locked but window \""
                 << compositor_window_
                 << "\" has the keyboard; the key stays on the page";
    }
    // The desktop's chords come before the window, as a Wayland compositor
    // runs its bindings before the client, unless the window inhibits them.
    // Matched as WebViewGuest::PreHandleKeyboardEvent matches a guest's keys.
    // TODO(domicile): a chord grabbed `whileInhibited` still reaches the
    // shell from an inhibiting window; the registry does not record it yet.
    const bool claimed = pressed && !key.repeat && !window.empty() &&
                         !inhibiting_.contains(window) &&
                         ShortcutRegistry::Get().Press(chord, ShellPage());
    const WindowKeys::Decision decision = keys_.Decide(key, window, claimed);
    if (decision.route != WindowKeys::Route::kPage) {
      ShortcutRegistry::Get().SetModifiers(held);
      if (!pressed) {
        ShortcutRegistry::Get().Release(chord, key.modifier, ShellPage());
      }
    }
    if (decision.route == WindowKeys::Route::kWindow) {
      ToChannel(base::BindOnce(
          [](const std::string& app, uint32_t keycode, bool down,
             bool delivered, ControlChannel* channel) {
            channel->SendKey(app, keycode, down);
            if (delivered) {
              channel->TellKeyDelivered(app);
            }
          },
          decision.window, key.keycode, pressed, decision.delivered));
    }
    const bool taken = decision.route != WindowKeys::Route::kPage;
    if (pressed) {
      char_taken_ = taken;
    }
    return taken;
  }

  // content::WebContentsObserver: a shell renderer that went away, or a shell
  // document that replaced the one pressed, answers nothing more. The presses
  // waiting on it settle unanswered, so no key waits for them forever.
  void PrimaryMainFrameRenderProcessGone(
      base::TerminationStatus status) override {
    AckAllAnswering();
  }

  void RenderFrameHostChanged(content::RenderFrameHost* old_host,
                              content::RenderFrameHost* new_host) override {
    if (new_host && new_host->IsInPrimaryMainFrame()) {
      AckAllAnswering();
    }
  }

 private:
  // The shell's main frame, as its channel knows it.
  Page ShellPage() const {
    const content::GlobalRenderFrameHostId id =
        page_->GetPrimaryMainFrame()->GetGlobalId();
    return Page{id.child_id.value(), id.frame_routing_id};
  }

  // Runs `send` with the shell's channel, on the channel's thread. Posted in
  // order, so the compositor hears the focus and the keys in the order the
  // owner decided them.
  void ToChannel(base::OnceCallback<void(ControlChannel*)> send) {
    content::GetIOThreadTaskRunner({})->PostTask(
        FROM_HERE,
        base::BindOnce(
            [](const Page& page,
               base::OnceCallback<void(ControlChannel*)> send) {
              if (ControlChannel* channel = ControlChannel::ForPage(page)) {
                std::move(send).Run(channel);
              }
            },
            ShellPage(), std::move(send)));
  }

  // Takes the compositor's keyboard back from a window a press took the keys
  // from. A press that gives a window the keys needs nothing here: the shell
  // asked for that window while it handled the press (`focusApp`), and
  // `Answer` sends the ask once the press settles.
  void TellCompositor() {
    if (!desk_.KeyWindow().empty() || compositor_window_.empty()) {
      return;
    }
    compositor_window_.clear();
    ToChannel(base::BindOnce(
        [](ControlChannel* channel) { channel->SendFocus(std::string()); }));
  }

  // The compositor hears a granted ask, before the keys typed after it. The
  // page hears a refused one, and its keys stay where the owner put them.
  void Answer(const DeskFocus::Grant& grant) {
    if (!grant.granted) {
      ToChannel(base::BindOnce(
          [](const std::string& window, ControlChannel* channel) {
            channel->TellFocusRefused(window);
          },
          grant.window));
      return;
    }
    compositor_window_ = grant.window;
    ToChannel(base::BindOnce(
        [](const std::string& window, ControlChannel* channel) {
          channel->SendFocus(window);
        },
        grant.window));
  }

  void AckAllAnswering() {
    const std::deque<uint64_t> waiting = answering_;
    for (uint64_t number : waiting) {
      PressAcked(number);
    }
  }

  void Settle(DeskFocus::Settled settled) {
    for (bool focuses : settled.focuses) {
      CHECK(!focuses_.empty());
      base::OnceClosure focus = std::move(focuses_.front());
      focuses_.pop_front();
      if (focuses) {
        std::move(focus).Run();
      }
    }
    for (const DeskFocus::Grant& grant : settled.grants) {
      Answer(grant);
    }
    TellCompositor();
    // A press still landing goes to its widget after this returns, so keys it
    // released wait until PressFinished: they must not reach that renderer
    // before the press does.
    if (landing_) {
      after_landing_.insert(after_landing_.end(), settled.released.begin(),
                            settled.released.end());
      return;
    }
    Send(settled.released);
  }

  void Send(const std::vector<DeskFocus::KeyId>& released) {
    for (DeskFocus::KeyId key : released) {
      auto found = held_.find(key);
      CHECK(found != held_.end());
      base::OnceClosure send = std::move(found->second);
      held_.erase(found);
      std::move(send).Run();
    }
  }

  const raw_ptr<content::WebContents> page_;
  DeskFocus desk_;
  // The serials of the presses still targeting, oldest first.
  std::deque<DeskFocus::Serial> targeting_;
  // The key `KeyMustWait` just held, until `HoldKey` hands it over.
  std::optional<DeskFocus::KeyId> waiting_key_;
  std::map<DeskFocus::KeyId, base::OnceClosure> held_;
  // How to focus where each unsettled press landed, in press order.
  std::deque<base::OnceClosure> focuses_;
  // The keys presses that settled during PressLanded released.
  std::vector<DeskFocus::KeyId> after_landing_;
  bool landing_ = false;
  // The presses on the shell that wait for its renderer, in press order, and
  // what is known of them.
  std::deque<uint64_t> answering_;
  std::map<uint64_t, DeskFocus::ShellAnswer> answers_;
  std::set<uint64_t> acked_;
  WindowKeys keys_;
  bool locked_ = false;
  // Whether the last key press went past the page, so its character does.
  bool char_taken_ = false;
  // The window the compositor last gave its keyboard, as far as the owner
  // knows, or empty for the shell.
  std::string compositor_window_;
  // The windows that hold a shortcuts inhibitor.
  std::set<std::string> inhibiting_;
};

// The owner of shell frame `page`'s focus, made if need be, or null once the
// frame is gone.
ShellPageFocus* OwnerOf(const Page& page) {
  content::RenderFrameHost* frame =
      content::RenderFrameHost::FromID(page.process, page.frame);
  if (frame == nullptr) {
    return nullptr;
  }
  content::WebContents* contents =
      content::WebContents::FromRenderFrameHost(frame);
  OwnShellPageFocus(contents);
  // Only this file sets the owner, and only to a ShellPageFocus.
  return static_cast<ShellPageFocus*>(
      content::GetDomicileFocusOwner(contents));
}

void ShellPageLocked(const Page& page, bool locked) {
  if (ShellPageFocus* owner = OwnerOf(page)) {
    owner->SetLocked(locked);
  }
}

void ShellPageLeft(const Page& page, const std::string& window) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  if (ShellPageFocus* owner = OwnerOf(page)) {
    owner->LeftPage(window);
  }
}

void ShellPageHeard(const Page& page, const DeskFocusLine& line) {
  if (ShellPageFocus* owner = OwnerOf(page)) {
    owner->Hear(line);
  }
}

}  // namespace

void OwnShellPageFocus(content::WebContents* contents) {
  if (content::GetDomicileFocusOwner(contents) != nullptr) {
    return;
  }
  content::SetDomicileFocusOwner(contents,
                                 std::make_unique<ShellPageFocus>(contents));
}

void StartDeskFocus() {
  SetDeskLockedSink(base::BindPostTask(content::GetUIThreadTaskRunner({}),
                                       base::BindRepeating(&ShellPageLocked)));
  SetDeskFocusSink(base::BindPostTask(content::GetUIThreadTaskRunner({}),
                                      base::BindRepeating(&ShellPageHeard)));
  SetWindowLeftPageSink(base::BindRepeating(&ShellPageLeft));
}

}  // namespace domicile
