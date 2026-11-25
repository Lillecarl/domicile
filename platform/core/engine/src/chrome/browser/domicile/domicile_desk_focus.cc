// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_desk_focus.h"

#include <deque>
#include <memory>
#include <string>
#include <utility>

#include "base/check.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/logging.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/strcat.h"
#include "base/task/bind_post_task.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "components/domicile/browser/control_channel.h"
#include "components/domicile/browser/desk_focus.h"
#include "components/domicile/browser/desk_focus_owner.h"
#include "components/domicile/browser/desk_lock.h"
#include "components/domicile/browser/shortcut_registry.h"
#include "components/domicile/browser/window_left_page.h"
#include "components/input/native_web_keyboard_event.h"
#include "content/public/browser/browser_task_traits.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/domicile_focus_owner.h"
#include "content/public/browser/global_routing_id.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_widget_host.h"
#include "content/public/browser/render_widget_host_observer.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "third_party/blink/public/common/input/web_input_event.h"
#include "ui/aura/client/focus_client.h"
#include "ui/aura/window.h"
#include "ui/aura/window_tree_host.h"
#include "ui/base/ime/input_method.h"
#include "ui/events/keycodes/dom/dom_key.h"
#include "ui/events/keycodes/dom/keycode_converter.h"

namespace domicile {
namespace {

// The window with aura's focus in `page`'s root window, or null.
aura::Window* FocusedAuraWindow(content::WebContents* page) {
  aura::Window* native = page->GetNativeView();
  aura::Window* root = native == nullptr ? nullptr : native->GetRootWindow();
  aura::client::FocusClient* client =
      root == nullptr ? nullptr : aura::client::GetFocusClient(root);
  return client == nullptr ? nullptr : client->GetFocusedWindow();
}

// Where aura's focus and the input method's text client are, for the logs
// around a sleep.
std::string FocusStateOf(content::WebContents* page) {
  aura::Window* native = page->GetNativeView();
  aura::Window* root = native == nullptr ? nullptr : native->GetRootWindow();
  if (root == nullptr) {
    return "no root window";
  }
  aura::Window* focused = FocusedAuraWindow(page);
  content::RenderWidgetHostView* view = page->GetRenderWidgetHostView();
  ui::InputMethod* ime = root->GetHost()->GetInputMethod();
  std::string state = "aura focus on ";
  if (focused == nullptr) {
    state += "nothing";
  } else if (view != nullptr && focused == view->GetNativeView()) {
    state += "the page's view";
  } else if (native->Contains(focused)) {
    state += base::StrCat({"a window in the page (", focused->GetName(), ")"});
  } else {
    state +=
        base::StrCat({"a window outside the page (", focused->GetName(), ")"});
  }
  state += root->IsVisible() ? ", root shown" : ", root hidden";
  state += ime == nullptr                         ? ", no input method"
           : ime->GetTextInputClient() == nullptr ? ", no text client"
                                                  : ", a text client";
  return state;
}

class ShellPageFocus : public content::DomicileFocusOwner,
                       public content::WebContentsObserver,
                       public content::RenderWidgetHost::InputEventObserver,
                       public content::RenderWidgetHostObserver,
                       public DeskFocusOwner::Client {
 public:
  explicit ShellPageFocus(content::WebContents* page)
      : content::WebContentsObserver(page),
        page_(page),
        owner_(*this, ShortcutRegistry::Get(), DeskLock::IsLocked()) {
    Observe(page->GetPrimaryMainFrame()->GetRenderWidgetHost());
  }

  ~ShellPageFocus() override { Observe(nullptr); }

  void SetLocked(bool locked) {
    owner_.SetLocked(locked);
    if (locked) {
      content::FocusDomicileShellPage(page_);
    }
  }

  void Hiding() {
    VLOG(1) << "domicile: every screen sleeps and the shell page hides; "
            << FocusStateOf(page_);
  }

  // The displays going dark take aura's focus off the page's view before
  // the page hides, and nothing gives it back: keys then reach no window
  // until a press. Focus the view again if aura's focus is on nothing, so
  // no other window loses it.
  void Shown() {
    if (FocusedAuraWindow(page_) == nullptr) {
      content::RenderWidgetHostView* view = page_->GetRenderWidgetHostView();
      if (view != nullptr) {
        view->Focus();
      }
    }
    VLOG(1) << "domicile: the shell page shows again; " << FocusStateOf(page_);
  }

  // What the shell's channel heard.
  void Hear(const DeskFocusLine& line) {
    switch (line.kind) {
      case DeskFocusLine::Kind::kRequested:
        owner_.Requested(line.window, line.serial);
        break;
      case DeskFocusLine::Kind::kCompositorFocused:
        owner_.CompositorFocused(line.window);
        break;
      case DeskFocusLine::Kind::kClosed:
        owner_.Closed(line.window);
        break;
      case DeskFocusLine::Kind::kInhibits:
        owner_.Inhibits(line.window, line.inhibits);
        break;
      case DeskFocusLine::Kind::kCompositorReplaced:
        owner_.CompositorReplaced();
        break;
      case DeskFocusLine::Kind::kChannelBound:
        owner_.ChannelBound();
        break;
      case DeskFocusLine::Kind::kShellEvent:
        owner_.ShellEvent(line.serial);
        EventSent(line.serial);
        break;
      case DeskFocusLine::Kind::kEventHandled:
        owner_.EventHandled(line.serial);
        break;
      case DeskFocusLine::Kind::kInputMarked:
        while (!shell_keys_.empty() &&
               shell_keys_.front().first <= line.serial) {
          const uint64_t key = shell_keys_.front().second;
          shell_keys_.pop_front();
          owner_.EventHandled(key);
        }
        break;
    }
  }

  // The shell claimed the chord of the key that is going now.
  void ChordClaimed() { EventSent(owner_.ChordClaimed()); }

  // The shell's page shows `window` nowhere any more: a switch of workspace,
  // or a closed window's <app> taken off.
  void LeftPage(const std::string& window) { owner_.LeftPage(window); }

  // content::DomicileFocusOwner:
  uint64_t PressStarted() override { return owner_.PressStarted(); }

  uint64_t PressLanded(uint64_t press,
                       content::WebContents* landed,
                       base::OnceClosure focus) override {
    const uint64_t number = owner_.PressLanded(
        press,
        landed == nullptr ? DeskFocus::Landed::kNowhere
        : landed == page_ ? DeskFocus::Landed::kShell
                          : DeskFocus::Landed::kGuest,
        std::move(focus));
    if (number != 0) {
      content::GetUIThreadTaskRunner({})->PostDelayedTask(
          FROM_HERE,
          base::BindOnce(&ShellPageFocus::Overdue, weak_factory_.GetWeakPtr(),
                         number),
          kAnswerTime);
    }
    return number;
  }

  void PressFinished() override { owner_.PressFinished(); }

  void PressAnswered(uint64_t press,
                     bool takes,
                     const std::string& window) override {
    owner_.PressAnswered(press, takes, window);
  }

  void PressAcked(uint64_t press) override { owner_.PressAcked(press); }

  bool KeyMustWait() override { return owner_.KeyMustWait(); }

  void HoldKey(base::OnceClosure send) override {
    owner_.HoldKey(std::move(send));
  }

  bool TakeKey(const input::NativeWebKeyboardEvent& event) override {
    using Type = blink::WebInputEvent::Type;
    using Kind = DeskFocusOwner::KeyEvent::Kind;
    const int modifiers = event.GetModifiers();
    return owner_.TakeKey(DeskFocusOwner::KeyEvent{
        .kind = event.GetType() == Type::kChar ? Kind::kChar
                : event.GetType() == Type::kRawKeyDown ||
                        event.GetType() == Type::kKeyDown
                    ? Kind::kPress
                    : Kind::kRelease,
        .evdev = static_cast<uint32_t>(ui::KeycodeConverter::DomCodeToEvdevCode(
            static_cast<ui::DomCode>(event.dom_code))),
        .held =
            Modifiers{
                (modifiers & blink::WebInputEvent::kAltKey) != 0,
                (modifiers & blink::WebInputEvent::kControlKey) != 0,
                (modifiers & blink::WebInputEvent::kShiftKey) != 0,
                (modifiers & blink::WebInputEvent::kMetaKey) != 0,
            },
        .repeat = (modifiers & blink::WebInputEvent::kIsAutoRepeat) != 0,
        .modifier = ui::KeycodeConverter::IsDomKeyForModifier(
            ui::DomKey(event.dom_key)),
    });
  }

  // content::WebContentsObserver: a shell renderer that went away, or a shell
  // document that replaced the one pressed, answers nothing more.
  void PrimaryMainFrameRenderProcessGone(
      base::TerminationStatus status) override {
    owner_.AnswersGone();
  }

  void RenderFrameHostChanged(content::RenderFrameHost* old_host,
                              content::RenderFrameHost* new_host) override {
    if (new_host && new_host->IsInPrimaryMainFrame()) {
      Observe(new_host->GetRenderWidgetHost());
      owner_.AnswersGone();
    }
  }

  // content::RenderWidgetHost::InputEventObserver, on the shell's own widget:
  // pointer input its renderer may forward to a window, and its acks.
  void OnInputEvent(const content::RenderWidgetHost& widget,
                    const blink::WebInputEvent& event,
                    InputEventSource source) override {
    if (!blink::WebInputEvent::IsKeyboardEventType(event.GetType())) {
      input_since_mark_ = true;
    }
  }

  void OnInputEventAck(const content::RenderWidgetHost& widget,
                       blink::mojom::InputEventResultSource source,
                       blink::mojom::InputEventResultState state,
                       const blink::WebInputEvent& event) override {
    // Posted: the router updates its queues after it tells observers.
    if (keys_wait_for_input_) {
      content::GetUIThreadTaskRunner({})->PostTask(
          FROM_HERE, base::BindOnce(&ShellPageFocus::InputSettled,
                                    weak_factory_.GetWeakPtr()));
    }
  }

  // content::RenderWidgetHostObserver:
  void RenderWidgetHostDestroyed(content::RenderWidgetHost* widget) override {
    if (widget == observed_) {
      Observe(nullptr);
    }
  }

  // Aura's focus left the shell's view: the releases of keys held for a
  // window will not reach it.
  void OnWebContentsLostFocus(
      content::RenderWidgetHost* render_widget_host) override {
    if (render_widget_host ==
        page_->GetPrimaryMainFrame()->GetRenderWidgetHost()) {
      owner_.FocusLeft();
    }
  }

  // DeskFocusOwner::Client:
  Page ShellPage() const override {
    const content::GlobalRenderFrameHostId id =
        page_->GetPrimaryMainFrame()->GetGlobalId();
    return Page{id.child_id.value(), id.frame_routing_id};
  }

  void SendFocus(const std::string& window) override {
    ToChannel(base::BindOnce(
        [](const std::string& window, ControlChannel* channel) {
          channel->SendFocus(window);
        },
        window));
  }

  void TellFocusRefused(const std::string& window) override {
    ToChannel(base::BindOnce(
        [](const std::string& window, ControlChannel* channel) {
          channel->TellFocusRefused(window);
        },
        window));
  }

  void TellInhibits(bool inhibits) override {
    ToChannel(base::BindOnce(
        [](bool inhibits, ControlChannel* channel) {
          channel->SetKeyboardWindowInhibits(inhibits);
        },
        inhibits));
  }

  void SendKey(const std::string& window,
               uint32_t keycode,
               bool down,
               bool delivered) override {
    // The window hears the key after the pointer input the shell's renderer
    // forwards to windows from before it: the channel holds the key until the
    // renderer says it handled that input.
    uint64_t mark = 0;
    if (input_since_mark_) {
      input_since_mark_ = false;
      mark = ++last_mark_;
    }
    ToChannel(base::BindOnce(
                  [](const std::string& window, uint32_t keycode, bool down,
                     bool delivered, ControlChannel* channel) {
                    channel->SendKey(window, keycode, down);
                    if (delivered) {
                      channel->TellKeyDelivered(window);
                    }
                  },
                  window, keycode, down, delivered),
              mark);
    // Asked after the send is queued, so the channel holds the key before the
    // renderer can say the mark.
    if (mark != 0) {
      content::DomicileRequestInputMark(page_, mark);
    }
  }

  // Asked once the key went: content sends it to the renderer after the owner
  // takes its turn, and the mark must follow the key.
  void MarkShellKey(uint64_t key) override {
    const uint64_t mark = ++last_mark_;
    shell_keys_.emplace_back(mark, key);
    EventSent(key);
    content::GetUIThreadTaskRunner({})->PostTask(
        FROM_HERE,
        base::BindOnce(
            [](base::WeakPtr<ShellPageFocus> self, uint64_t mark) {
              if (self) {
                content::DomicileRequestInputMark(self->page_, mark);
              }
            },
            weak_factory_.GetWeakPtr(), mark));
  }

  uint64_t KeyTarget() override {
    content::RenderFrameHost* frame = page_->GetFocusedFrame();
    return frame == nullptr
               ? 0
               : reinterpret_cast<uintptr_t>(
                     content::WebContents::FromRenderFrameHost(frame));
  }

  bool InputPending() override {
    keys_wait_for_input_ = !input_overdue_ &&
                           content::DomicileInputPending(page_);
    if (!keys_wait_for_input_) {
      input_overdue_timer_.Stop();
    } else if (!input_overdue_timer_.IsRunning()) {
      input_overdue_timer_.Start(FROM_HERE, kAnswerTime, this,
                                 &ShellPageFocus::InputOverdue);
    }
    return keys_wait_for_input_;
  }

 private:
  // Every key waits for a press on the shell until its renderer answers, so a
  // shell that hangs would hold every key, a browser page's too. Longer than
  // any answer a working shell gives: a press takes it a few milliseconds.
  static constexpr base::TimeDelta kAnswerTime = base::Seconds(1);

  void Overdue(uint64_t press) { owner_.PressOverdue(press); }

  // The keys after event `serial` wait for the shell as long as for a press.
  void EventSent(uint64_t serial) {
    content::GetUIThreadTaskRunner({})->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(&ShellPageFocus::EventOverdue,
                       weak_factory_.GetWeakPtr(), serial),
        kAnswerTime);
  }

  void EventOverdue(uint64_t serial) { owner_.EventOverdue(serial); }

  void InputSettled() { owner_.InputSettled(); }

  // The browser held the shell's input for longer than a working renderer
  // takes to acknowledge it: the keys waiting for it go.
  void InputOverdue() {
    LOG(WARNING) << "domicile: the shell's input was not acknowledged in "
                    "time; the keys waiting for it go";
    input_overdue_ = true;
    owner_.InputSettled();
    input_overdue_ = false;
  }

  void Observe(content::RenderWidgetHost* widget) {
    if (widget == observed_) {
      return;
    }
    if (observed_) {
      observed_->RemoveInputEventObserver(this);
      observed_->RemoveObserver(this);
    }
    observed_ = widget;
    if (observed_) {
      observed_->AddInputEventObserver(this);
      observed_->AddObserver(this);
    }
  }

  // Runs `send` with the shell's channel, on the channel's thread, once the
  // renderer said `mark` (0: at once). Queued in order, so the compositor
  // hears the focus and the keys in the order the owner decided them, and
  // before the pointer input the renderer forwards after this.
  void ToChannel(base::OnceCallback<void(ControlChannel*)> send,
                 uint64_t mark = 0) {
    const Page page = ShellPage();
    ControlChannel::QueueFromOwner(page, mark, std::move(send));
    content::GetIOThreadTaskRunner({})->PostTask(
        FROM_HERE, base::BindOnce(&ControlChannel::TakeOwnerSends, page));
  }

  const raw_ptr<content::WebContents> page_;
  DeskFocusOwner owner_;
  // The shell's widget, whose input and acks this watches.
  raw_ptr<content::RenderWidgetHost> observed_ = nullptr;
  // Whether the shell's renderer got pointer input since the last key for a
  // window asked it for a mark.
  bool input_since_mark_ = false;
  uint64_t last_mark_ = 0;
  // The marks asked after keys for the shell's document, oldest first, with
  // each key's serial.
  std::deque<std::pair<uint64_t, uint64_t>> shell_keys_;
  // Whether the owner holds keys for the shell's input in the browser.
  bool keys_wait_for_input_ = false;
  bool input_overdue_ = false;
  base::OneShotTimer input_overdue_timer_;
  base::WeakPtrFactory<ShellPageFocus> weak_factory_{this};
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

void ShellPageClaimed(const Page& page) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  if (ShellPageFocus* owner = OwnerOf(page)) {
    owner->ChordClaimed();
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

void ShellPageHiding(content::WebContents* contents) {
  OwnShellPageFocus(contents);
  static_cast<ShellPageFocus*>(content::GetDomicileFocusOwner(contents))
      ->Hiding();
}

void ShellPageShown(content::WebContents* contents) {
  OwnShellPageFocus(contents);
  static_cast<ShellPageFocus*>(content::GetDomicileFocusOwner(contents))
      ->Shown();
}

void StartDeskFocus() {
  SetDeskLockedSink(base::BindPostTask(content::GetUIThreadTaskRunner({}),
                                       base::BindRepeating(&ShellPageLocked)));
  SetDeskFocusSink(base::BindPostTask(content::GetUIThreadTaskRunner({}),
                                      base::BindRepeating(&ShellPageHeard)));
  SetWindowLeftPageSink(base::BindRepeating(&ShellPageLeft));
  ShortcutRegistry::Get().SetClaimedSink(
      base::BindRepeating(&ShellPageClaimed));
}

}  // namespace domicile
