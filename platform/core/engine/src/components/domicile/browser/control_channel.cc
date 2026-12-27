// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/control_channel.h"

#include <algorithm>
#include <iterator>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include "base/base64.h"
#include "base/check.h"
#include "base/containers/flat_map.h"
#include "base/command_line.h"
#include "base/dcheck_is_on.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/memory/raw_ptr.h"
#include "base/no_destructor.h"
#include "base/notreached.h"
#include "base/numerics/safe_conversions.h"
#include "base/synchronization/lock.h"
#include "base/task/bind_post_task.h"
#include "base/task/sequenced_task_runner.h"
#include "base/thread_annotations.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "components/domicile/browser/desk_lock.h"
#include "components/domicile/browser/desk_pointer_hiding.h"
#include "components/domicile/browser/desk_serial.h"
#include "components/domicile/browser/extension_settings.h"
#include "components/domicile/browser/input_method_lines.h"
#include "components/domicile/browser/page_drag.h"
#include "components/domicile/browser/portal_request.h"
#include "components/domicile/browser/shell_swap.h"
#include "components/domicile/browser/system_call.h"
#include "components/domicile/common/cursor_shape.h"
#include "components/domicile/common/display_transform.h"
#include "components/domicile/common/domicile_scheme.h"
#include "components/domicile/common/host_lines.h"
#include "components/domicile/common/theme.h"
#include "components/domicile/common/written_lines.h"
#include "net/base/net_errors.h"
#include "ui/gfx/geometry/point_f.h"

namespace domicile {
namespace {

// `deliver`, posted to this sequence with the desk's serial read where the
// browser matched the input, before the hop: a press numbered in between must
// not count as handled when the page next asks for the keys.
template <typename... Args>
base::RepeatingCallback<void(Args...)> PostWithSerial(
    base::RepeatingCallback<void(Args..., uint64_t)> deliver) {
  return base::BindRepeating(
      [](scoped_refptr<base::SequencedTaskRunner> runner,
         const base::RepeatingCallback<void(Args..., uint64_t)>& deliver,
         Args... args) {
        runner->PostTask(FROM_HERE, base::BindOnce(deliver, args...,
                                                   DeskSerial::Current()));
      },
      base::SequencedTaskRunner::GetCurrentDefault(), std::move(deliver));
}

// Storage for SetBrowserProfilesSink's callback.
BrowserProfilesSink& BrowserProfilesSlot() {
  static base::NoDestructor<BrowserProfilesSink> sink;
  return *sink;
}

// Storage for SetDeskLockedSink's callback.
DeskLockedSink& DeskLockedSlot() {
  static base::NoDestructor<DeskLockedSink> sink;
  return *sink;
}

// Storage for SetDeskFocusSink's callback.
DeskFocusSink& DeskFocusSlot() {
  static base::NoDestructor<DeskFocusSink> sink;
  return *sink;
}

// Every channel alive, oldest first, for ControlChannel::ForPage. Touched on
// the channels' own sequence only.
std::vector<ControlChannel*>& LiveChannels() {
  static base::NoDestructor<std::vector<ControlChannel*>> channels;
  return *channels;
}

// A send the desk's focus owner queued for a page's channel.
struct OwnerSend {
  Page page;
  uint64_t mark = 0;
  base::OnceCallback<void(ControlChannel*)> send;
};

// What the owner queued and no channel took yet, oldest first. The owner
// queues on the UI thread; the channels take on their own sequence.
struct OwnerSendQueue {
  base::Lock lock;
  std::vector<OwnerSend> sends GUARDED_BY(lock);
};

OwnerSendQueue& QueuedOwnerSends() {
  static base::NoDestructor<OwnerSendQueue> queue;
  return *queue;
}

// Removes and returns the sends queued for `page`, oldest first.
std::vector<OwnerSend> TakeQueued(const Page& page) {
  OwnerSendQueue& queue = QueuedOwnerSends();
  base::AutoLock hold(queue.lock);
  auto mine = std::stable_partition(
      queue.sends.begin(), queue.sends.end(),
      [&](const OwnerSend& each) { return !(each.page == page); });
  std::vector<OwnerSend> taken(std::make_move_iterator(mine),
                               std::make_move_iterator(queue.sends.end()));
  queue.sends.erase(mine, queue.sends.end());
  return taken;
}

// Storage for SetSpellcheckSink's callback.
SpellcheckSink& SpellcheckSlot() {
  static base::NoDestructor<SpellcheckSink> sink;
  return *sink;
}

// Storage for SetAgentInputSink's callback.
AgentInputSink& AgentInputSlot() {
  static base::NoDestructor<AgentInputSink> sink;
  return *sink;
}

// Storage for SetAgentHoldsSink's callback.
AgentHoldsSink& AgentHoldsSlot() {
  static base::NoDestructor<AgentHoldsSink> sink;
  return *sink;
}

// The read buffer. One message is a line of JSON; this is sized for a batch of
// them rather than for the largest one, because the remainder is carried across
// reads anyway.
constexpr int kReadBufferSize = 16 * 1024;

std::string Line(const base::DictValue& message) {
  std::string line;
  base::JSONWriter::Write(message, &line);
  return line;
}

// `desk_cursor`: the pointer on screen, or no `image` while it is hidden.
base::DictValue DeskCursorMessage(const ui::DeskCursorImage& image) {
  wire::ChromeLineDeskCursor line;
  if (!image.hidden()) {
    line.image = wire::CursorImage{
        .bgra = base::Base64Encode(image.bgra),
        .hotspot = {image.hotspot.x(), image.hotspot.y()},
        .scale = image.scale,
        .size = {base::checked_cast<uint32_t>(image.size.width()),
                 base::checked_cast<uint32_t>(image.size.height())}};
  }
  return wire::WriteLine(line);
}

ui::NativeGestureKind GestureKindFromMojo(mojom::GestureKind kind) {
  switch (kind) {
    case mojom::GestureKind::kSwipe:
      return ui::NativeGestureKind::kSwipe;
    case mojom::GestureKind::kPinch:
      return ui::NativeGestureKind::kPinch;
    case mojom::GestureKind::kHold:
      return ui::NativeGestureKind::kHold;
    case mojom::GestureKind::kEdge:
      return ui::NativeGestureKind::kEdge;
  }
  NOTREACHED();
}

mojom::GestureKind GestureKindToMojo(ui::NativeGestureKind kind) {
  switch (kind) {
    case ui::NativeGestureKind::kSwipe:
      return mojom::GestureKind::kSwipe;
    case ui::NativeGestureKind::kPinch:
      return mojom::GestureKind::kPinch;
    case ui::NativeGestureKind::kHold:
      return mojom::GestureKind::kHold;
    case ui::NativeGestureKind::kEdge:
      return mojom::GestureKind::kEdge;
  }
  NOTREACHED();
}

std::optional<ui::NativeGestureEdge> GestureEdgeFromMojo(
    std::optional<mojom::GestureEdge> edge) {
  if (!edge) {
    return std::nullopt;
  }
  switch (*edge) {
    case mojom::GestureEdge::kLeft:
      return ui::NativeGestureEdge::kLeft;
    case mojom::GestureEdge::kRight:
      return ui::NativeGestureEdge::kRight;
    case mojom::GestureEdge::kTop:
      return ui::NativeGestureEdge::kTop;
    case mojom::GestureEdge::kBottom:
      return ui::NativeGestureEdge::kBottom;
  }
  NOTREACHED();
}

std::optional<mojom::GestureEdge> GestureEdgeToMojo(
    std::optional<ui::NativeGestureEdge> edge) {
  if (!edge) {
    return std::nullopt;
  }
  switch (*edge) {
    case ui::NativeGestureEdge::kLeft:
      return mojom::GestureEdge::kLeft;
    case ui::NativeGestureEdge::kRight:
      return mojom::GestureEdge::kRight;
    case ui::NativeGestureEdge::kTop:
      return mojom::GestureEdge::kTop;
    case ui::NativeGestureEdge::kBottom:
      return mojom::GestureEdge::kBottom;
  }
  NOTREACHED();
}

mojom::GesturePhase GesturePhaseToMojo(ui::NativeGesturePhase phase) {
  switch (phase) {
    case ui::NativeGesturePhase::kBegin:
      return mojom::GesturePhase::kBegin;
    case ui::NativeGesturePhase::kUpdate:
      return mojom::GesturePhase::kUpdate;
    case ui::NativeGesturePhase::kEnd:
      return mojom::GesturePhase::kEnd;
  }
  NOTREACHED();
}

TapModifier TapModifierFromMojo(mojom::TapModifier modifier) {
  switch (modifier) {
    case mojom::TapModifier::kAlt:
      return TapModifier::kAlt;
    case mojom::TapModifier::kCtrl:
      return TapModifier::kCtrl;
    case mojom::TapModifier::kShift:
      return TapModifier::kShift;
    case mojom::TapModifier::kMeta:
      return TapModifier::kMeta;
  }
}

mojom::TapModifier TapModifierToMojo(TapModifier modifier) {
  switch (modifier) {
    case TapModifier::kAlt:
      return mojom::TapModifier::kAlt;
    case TapModifier::kCtrl:
      return mojom::TapModifier::kCtrl;
    case TapModifier::kShift:
      return mojom::TapModifier::kShift;
    case TapModifier::kMeta:
      return mojom::TapModifier::kMeta;
  }
}

GestureGrab GestureGrabFromMojo(const mojom::GestureGrab& grab) {
  return GestureGrab{GestureKindFromMojo(grab.kind), grab.fingers,
                     GestureEdgeFromMojo(grab.edge)};
}

}  // namespace

class ControlChannel::OwnerSendsFirst : public mojo::MessageFilter {
 public:
  explicit OwnerSendsFirst(ControlChannel* channel) : channel_(channel) {}

  bool WillDispatch(mojo::Message* message) override {
    channel_->TakeQueuedSends();
    return true;
  }

  void DidDispatchOrReject(mojo::Message* message, bool accepted) override {}

 private:
  const raw_ptr<ControlChannel> channel_;
};

ControlChannel::ControlChannel(
    const std::string& socket_path,
    mojo::PendingReceiver<mojom::ControlChannel> receiver,
    KeymapSink keymap_sink,
    PointerWarpSink warp_sink,
    PointerConfineSink confine_sink,
    ThemeSink theme_sink,
    ExtensionsSink extensions_sink,
    CursorThemeSink cursor_theme_sink,
    ForceDarkSink force_dark_sink,
    const Page& page)
    : socket_path_(socket_path),
      keymap_sink_(std::move(keymap_sink)),
      warp_sink_(std::move(warp_sink)),
      confine_sink_(std::move(confine_sink)),
      theme_sink_(std::move(theme_sink)),
      extensions_sink_(std::move(extensions_sink)),
      cursor_theme_sink_(std::move(cursor_theme_sink)),
      force_dark_sink_(std::move(force_dark_sink)),
      page_(page),
      receiver_(this, std::move(receiver)),
      read_buffer_(
          base::MakeRefCounted<net::IOBufferWithSize>(kReadBufferSize)) {
  LiveChannels().push_back(this);
  receiver_.SetFilter(std::make_unique<OwnerSendsFirst>(this));
  TellDeskFocus({.kind = DeskFocusLine::Kind::kChannelBound});
  // The page going away takes this with it; nothing else owns it.
  receiver_.set_disconnect_handler(
      base::BindOnce([](ControlChannel* self) { delete self; },
                     base::Unretained(this)));
  // Both directions of the shortcut leg, in one place. The registry matches a
  // chord wherever the key arrived -- which for a browser window is the UI
  // thread, in the guest's delegate -- so what it is handed is posted back
  // here, where `client_` is bound and where this object may be touched at all.
  channel_ = ShortcutRegistry::Get().AddChannel(
      page,
      PostWithSerial<Chord>(base::BindRepeating(
          &ControlChannel::DeliverShortcut, weak_factory_.GetWeakPtr())),
      base::BindPostTaskToCurrentDefault(base::BindRepeating(
          &ControlChannel::DeliverRelease, weak_factory_.GetWeakPtr())),
      base::BindPostTaskToCurrentDefault(base::BindRepeating(
          &ControlChannel::DeliverModifiers, weak_factory_.GetWeakPtr())));
  activity_ = DeskActivity::Get().AddListener(
      base::BindPostTaskToCurrentDefault(base::BindRepeating(
          &ControlChannel::SomebodyIsHere, weak_factory_.GetWeakPtr())));
  faults_ = DeskFaults::Get().AddListener(
      base::BindPostTaskToCurrentDefault(base::BindRepeating(
          &ControlChannel::FaultFound, weak_factory_.GetWeakPtr())));
  gestures_ = DeskGestures::Get().AddChannel(
      PostWithSerial<const ui::NativeGesture&>(base::BindRepeating(
          &ControlChannel::DeliverGesture, weak_factory_.GetWeakPtr())),
      base::BindPostTaskToCurrentDefault(base::BindRepeating(
          &ControlChannel::ForwardGesture, weak_factory_.GetWeakPtr())));
  taps_ = DeskModifierTaps::Get().AddChannel(
      PostWithSerial<TapModifier, base::TimeDelta>(base::BindRepeating(
          &ControlChannel::DeliverModifierTap, weak_factory_.GetWeakPtr())));
  pointer_ = DeskPointer::Get().AddListener(
      base::BindPostTaskToCurrentDefault(base::BindRepeating(
          &ControlChannel::DeskPointerMoved, weak_factory_.GetWeakPtr())));
  cursor_ = ui::DeskCursorImageSource::Get().AddListener(
      base::BindPostTaskToCurrentDefault(base::BindRepeating(
          &ControlChannel::DeskCursorChanged, weak_factory_.GetWeakPtr())));
  // The field is changed and a key typed on the UI thread, where the window's
  // input method is; both are posted here like the registry's deliveries.
  input_method_ = ui::DeskInputMethod::Get().AddChannel(
      base::BindPostTaskToCurrentDefault(base::BindRepeating(
          &ControlChannel::SendTextField, weak_factory_.GetWeakPtr())),
      base::BindPostTaskToCurrentDefault(base::BindRepeating(
          &ControlChannel::SendKeyForInputMethod,
          weak_factory_.GetWeakPtr())));
  // Keys go down on the UI thread, likewise.
  screen_reader_ = ui::ScreenReaderKeys::Get().AddChannel(
      base::BindPostTaskToCurrentDefault(base::BindRepeating(
          &ControlChannel::SendScreenReaderKey, weak_factory_.GetWeakPtr())));
  give_up_at_ = base::TimeTicks::Now() + kReachFor;
  Connect();
}

ControlChannel::~ControlChannel() {
  std::erase(LiveChannels(), this);
  ui::ScreenReaderKeys::Get().RemoveChannel(screen_reader_);
  ui::DeskInputMethod::Get().RemoveChannel(input_method_);
  ui::DeskCursorImageSource::Get().RemoveListener(cursor_);
  DeskPointer::Get().RemoveListener(pointer_);
  DeskModifierTaps::Get().RemoveChannel(taps_);
  DeskGestures::Get().RemoveChannel(gestures_);
  DeskFaults::Get().RemoveListener(faults_);
  DeskActivity::Get().RemoveListener(activity_);
  ShortcutRegistry::Get().RemoveChannel(channel_);
}

void ControlChannel::Connect() {
  socket_ = std::make_unique<net::UnixDomainClientSocket>(
      socket_path_, /*use_abstract_namespace=*/false);
  const int result = socket_->Connect(base::BindOnce(
      &ControlChannel::OnConnect, weak_factory_.GetWeakPtr()));
  if (result != net::ERR_IO_PENDING) {
    OnConnect(result);
  }
}

void ControlChannel::OnConnect(int result) {
  // connect() fails with EAGAIN while the compositor's queue is full. //net
  // waits for that socket, finds it writable and says it connected. Read as a
  // connection that hung up, it would be tried again at once, without end.
  if (result != net::OK || !socket_->IsConnected()) {
    OnConnectFailed();
    return;
  }

  connected_ = true;
  const bool replacing = ever_connected_;
  ever_connected_ = true;

  // The handshake, which the page used to send and the browser now owns. A
  // compositor that disagrees about the version says so in `welcome`, and that
  // is the check this exists for.
  // A checked build is much slower; the compositor tells the person.
  std::vector<std::string> greeting = {Line(wire::WriteLine(
      wire::ChromeLineHello{.checked = DCHECK_IS_ON(),
                            .protocol_version = kProtocolVersion}))};
  // Then the pointer as it is, which the compositor otherwise hears only
  // when it next changes.
  if (const std::optional<ui::DeskCursorImage> cursor =
          ui::DeskCursorImageSource::Get().current()) {
    greeting.push_back(Line(DeskCursorMessage(*cursor)));
  }
  pending_.insert(pending_.begin(), greeting.begin(), greeting.end());

  // A config change made while no compositor was there was asked of the one
  // that hung up, so the new compositor must not answer it: the page hears it
  // refused, before anything the new one answers.
  if (replacing) {
    std::erase_if(pending_, [](const std::string& line) {
      return ConfigChangeLine(line).has_value();
    });
    RefuseTheUnansweredConfigChanges();
  }
  // Before anything the new compositor says, so the page resubscribes against
  // the desk state that follows. A page with no client yet has nothing to
  // resubscribe.
  if (replacing && client_) {
    client_->CompositorReplaced();
  }
  if (replacing) {
    TellDeskFocus({.kind = DeskFocusLine::Kind::kCompositorReplaced});
  }

  ReadLoop();
  FlushQueue();
}

void ControlChannel::OnHungUp() {
  connected_ = false;
  // The input method went with the compositor. A key held for it is never
  // passed back, so the window's next key is no longer held behind it.
  ui::DeskInputMethod::Get().SetComposing(false);
  // So did the screen reader's way to hear a key.
  ui::ScreenReaderKeys::Get().SetGrabs(ui::ScreenReaderGrabs());
  if (writing_) {
    RequeueTheLineInFlight();
  }
  socket_.reset();
  framer_ = std::make_unique<LineFramer>();

  // A queued call and a queued config change are ended below, so the next
  // compositor must not answer either.
  // Everything else the page said still goes: a line about a window the next
  // compositor never had is one it ignores.
  std::erase_if(pending_, [](const std::string& line) {
    return IsAskedOfOneCompositor(line);
  });

  for (const std::string& line : calls_.EndAll()) {
    DispatchLine(line, /*from_compositor=*/false);
  }
  RefuseTheUnansweredConfigChanges();
  std::set<std::string> apps;
  apps.swap(open_apps_);
  for (const std::string& app_id : apps) {
    DispatchLine(
        Line(wire::WriteLine(wire::HostLineAppClosed{.app_id = app_id})),
        /*from_compositor=*/false);
  }
  // Every agent's seat went with it.
  if (!AgentHoldsSlot().is_null()) {
    AgentHoldsSlot().Run(AgentHolds(), AgentInputTell());
  }

  LOG(WARNING) << "domicile: the compositor on " << socket_path_
               << " hung up; waiting " << kReachFor.InSeconds()
               << "s for the next one.";
  give_up_at_ = base::TimeTicks::Now() + kReachFor;
  Connect();
}

void ControlChannel::OnConnectFailed() {
  socket_.reset();
  if (base::TimeTicks::Now() >= give_up_at_) {
    // Say so rather than sit there. A shell whose channel never connected has
    // no desktop behind it, and silence is the failure mode ERRORS.md exists to
    // prevent.
    LOG(ERROR) << "domicile: no compositor on " << socket_path_ << " after "
               << kReachFor.InSeconds()
               << "s. The desktop's control channel will not connect; the "
                  "shell will render but no window will work.";
    client_.reset();
    // Closing the page's end is what makes the failure visible. `this` is
    // destroyed by the disconnect handler, so nothing may touch it after.
    receiver_.reset();
    delete this;
    return;
  }
  retry_timer_.Start(FROM_HERE, kRetryEvery,
                     base::BindOnce(&ControlChannel::Connect,
                                    weak_factory_.GetWeakPtr()));
}

void ControlChannel::SetClient(
    mojo::PendingRemote<mojom::ControlChannelClient> client) {
  client_.Bind(std::move(client));
  // Swapped out rather than read in place, so the vector is freed and nothing
  // is held once the page is bound.
  std::vector<std::string> held;
  held.swap(held_);
  for (const std::string& line : held) {
    DispatchLine(line, /*from_compositor=*/false);
  }
}

void ControlChannel::Spawn(const std::vector<std::string>& command,
                           const std::string& from) {
  // An empty argv is refused here as well as in the renderer, because the
  // renderer's check is advice: this process is the one that must not hand an
  // empty command to the compositor.
  if (command.empty()) {
    return;
  }

  // `from` is left out for none, as a compositor before it expects.
  SendMessage(wire::WriteLine(wire::ChromeLineSpawn{
      .command = command,
      .from = from.empty() ? std::nullopt : std::make_optional(from)}));
}

void ControlChannel::SendMessage(base::DictValue message) {
  std::string line;
  if (!base::JSONWriter::Write(message, &line)) {
    return;
  }
  Send(line);
}

namespace {

base::DictValue Typed(const char* type) {
  base::DictValue message;
  message.Set("type", type);
  return message;
}

base::DictValue ForApp(const char* type, const std::string& app_id) {
  base::DictValue message = Typed(type);
  message.Set("app_id", app_id);
  return message;
}

base::ListValue Size(double width, double height) {
  base::ListValue size;
  size.Append(width);
  size.Append(height);
  return size;
}

// A window's owner, as the wire says it. The wire's integers are already in
// their types' ranges: the generated reader refuses a line whose are not.
mojom::WindowOwnerPtr OwnerOf(wire::Owner owner) {
  mojom::WindowSandboxPtr sandbox;
  if (owner.sandbox) {
    sandbox = mojom::WindowSandbox::New(std::move(owner.sandbox->engine),
                                        std::move(owner.sandbox->app_id),
                                        std::move(owner.sandbox->instance_id));
  }
  return mojom::WindowOwner::New(owner.pid, owner.uid, owner.gid,
                                 owner.pidfd_inode, std::move(sandbox));
}

// The synced frames a move shows with, none when it names none.
std::vector<mojom::AppFramePtr> FramesOf(
    std::optional<std::vector<wire::AppFrame>> frames) {
  std::vector<mojom::AppFramePtr> told;
  for (wire::AppFrame& frame : frames.value_or(std::vector<wire::AppFrame>())) {
    told.push_back(mojom::AppFrame::New(std::move(frame.app_id), frame.frame));
  }
  return told;
}

// The `mojom` enum of a generated one, by its wire name: both are the
// schema's names (`wire_enums.h`), so every name is found.
template <typename Mojom, typename Wire>
Mojom MojomOf(Wire value,
              std::optional<Mojom> (*from_wire)(std::string_view name)) {
  const std::optional<Mojom> named = from_wire(wire::NameOf(value));
  CHECK(named) << "domicile: `" << wire::NameOf(value)
               << "` is in the protocol's schema and not in wire_enums.h; "
                  "run `bun run generate` in platform/sdk/core.";
  return *named;
}

// Whether `line` is for this process rather than the page, which is heard
// before the page has given this channel somewhere to send what it reads.
bool ForThisProcess(const wire::HostLine& line) {
  return std::holds_alternative<wire::HostLineKeymap>(line) ||
         std::holds_alternative<wire::HostLineForceDark>(line) ||
         std::holds_alternative<wire::HostLineSpellcheck>(line) ||
         std::holds_alternative<wire::HostLineInputMethod>(line) ||
         std::holds_alternative<wire::HostLineScreenReaderGrabs>(line) ||
         std::holds_alternative<wire::HostLineAgentInput>(line) ||
         std::holds_alternative<wire::HostLineComposition>(line) ||
         std::holds_alternative<wire::HostLineKeyPassed>(line) ||
         std::holds_alternative<wire::HostLineExtensions>(line) ||
         std::holds_alternative<wire::HostLineBrowserProfiles>(line);
}

}  // namespace

void ControlChannel::FocusApp(const std::string& app_id, uint64_t serial) {
  AskForKeys(app_id, serial);
}

// Words to match and nothing else: the message asks the compositor what in
// the home matches, and says nothing about where to look.
void ControlChannel::SearchFiles(const std::string& query) {
  base::DictValue message = Typed("search_files");
  message.Set("query", query);
  SendMessage(std::move(message));
}

// Wrapped rather than read: the compositor judges the call. See
// components/domicile/browser/system_call.h.
void ControlChannel::CallSystem(uint32_t id, const std::string& request) {
  std::optional<std::string> line = SystemRequestLine(id, request);
  if (!line) {
    LOG(WARNING) << "domicile: a page's system call " << id
                 << " is not a JSON object with a `call`, or nests too deep; "
                    "it was dropped.";
    return;
  }
  calls_.Called(id);
  Send(*line);
}

// Wrapped rather than read, like CallSystem: the compositor judges the answer.
// See components/domicile/browser/portal_request.h.
void ControlChannel::AnswerPortalRequest(uint32_t id,
                                         const std::string& answer) {
  std::optional<std::string> line = PortalAnswerLine(id, answer);
  if (!line) {
    LOG(WARNING) << "domicile: a page's answer to portal request " << id
                 << " is not a JSON object with a `kind`, or nests too deep; "
                    "it was dropped.";
    return;
  }
  Send(*line);
}

// Checked only for its type, like CallSystem: the compositor judges the
// change. See components/domicile/browser/system_call.h.
void ControlChannel::ChangeConfig(const std::string& request) {
  std::optional<std::string> line = ConfigChangeLine(request);
  if (!line) {
    LOG(ERROR) << "domicile: a page's change to the config is not a JSON "
                  "object whose `type` is a change to the config, or nests too "
                  "deep; it was dropped.";
    return;
  }
  ++config_changes_unanswered_;
  Send(*line);
}

void ControlChannel::RefuseTheUnansweredConfigChanges() {
  base::DictValue refusal = Typed("config_overrides");
  refusal.Set("overrides", base::ListValue());
  refusal.Set("refused", "the compositor exited before it answered");
  const std::string line = Line(refusal);
  for (; config_changes_unanswered_ > 0; --config_changes_unanswered_) {
    DispatchLine(line, /*from_compositor=*/false);
  }
}

// The one member that names a row of the clipboard, and the whole of what a
// page may do to the seat's selection: it says which of the things already
// copied to put back, and cannot say what was copied.
void ControlChannel::CopyClipboardEntry(uint32_t entry) {
  base::DictValue message = Typed("copy_clipboard_entry");
  message.Set("entry", static_cast<int>(entry));
  SendMessage(std::move(message));
}

// An id, as CopyClipboardEntry's is: a page can forget a copy but not name one
// that was never made.
void ControlChannel::RemoveClipboardEntry(uint32_t entry) {
  base::DictValue message = Typed("remove_clipboard_entry");
  message.Set("entry", static_cast<int>(entry));
  SendMessage(std::move(message));
}

// An icon and a button, and nothing about what the click does: that is the
// application's. The wire names are `domicile_protocol::TrayAction`'s.
void ControlChannel::ActivateTrayItem(const std::string& id,
                                      mojom::TrayAction action) {
  base::DictValue message = Typed("activate_tray_item");
  message.Set("id", id);
  switch (action) {
    case mojom::TrayAction::kPrimary:
      message.Set("action", "primary");
      break;
    case mojom::TrayAction::kSecondary:
      message.Set("action", "secondary");
      break;
    case mojom::TrayAction::kContext:
      message.Set("action", "context");
      break;
  }
  SendMessage(std::move(message));
}

// Ids and nothing else, as CopyClipboardEntry's entry is. Written as ints for
// the reason Notification.id is 32 bits: the compositor's ids never come near
// two billion.
void ControlChannel::DismissNotifications(const std::vector<uint32_t>& ids) {
  base::ListValue listed;
  for (uint32_t id : ids) {
    listed.Append(static_cast<int>(id));
  }
  base::DictValue message = Typed("dismiss_notifications");
  message.Set("ids", std::move(listed));
  SendMessage(std::move(message));
}

void ControlChannel::InvokeNotificationAction(uint32_t id,
                                              const std::string& action) {
  base::DictValue message = Typed("invoke_notification_action");
  message.Set("id", static_cast<int>(id));
  message.Set("action", action);
  SendMessage(std::move(message));
}

void ControlChannel::ReplyToNotification(uint32_t id,
                                         const std::string& text) {
  base::DictValue message = Typed("reply_to_notification");
  message.Set("id", static_cast<int>(id));
  message.Set("text", text);
  SendMessage(std::move(message));
}

void ControlChannel::FocusChrome(uint64_t serial) {
  AskForKeys(std::string(), serial);
}

// The owner decides an ask by the input it follows and sends what it grants
// itself, after the keys and focus it decided before. With no owner the ask
// goes as it is.
void ControlChannel::AskForKeys(const std::string& window, uint64_t serial) {
  if (DeskFocusSlot().is_null()) {
    SendFocus(window);
    return;
  }
  TellDeskFocus({.kind = DeskFocusLine::Kind::kRequested,
                 .window = window,
                 .serial = serial});
}

void ControlChannel::SyncFrames() {
  SendMessage(Typed("sync_frames"));
}

// NOTHING IS SENT, AND THAT IS THE MEMBER RATHER THAN AN OMISSION. The pointer
// a shell is asking about is the one this process draws -- on the platform
// that scans out it is a cursor plane, and the compositor has never heard of
// it. So this goes up to the UI thread and no further, which is the same shape
// `GrabShortcut` has for the same kind of reason.
void ControlChannel::WarpPointer(double x,
                                 double y,
                                 const std::vector<gfx::RectF>& only_over,
                                 const std::optional<gfx::RectF>& unless_over) {
  warp_sink_.Run(x, y, only_over, unless_over);
}

// Nothing is sent, for WarpPointer's reason. The answer comes back from the UI
// thread, and the page's callback must run on this one.
void ControlChannel::ConfinePointer(const std::vector<gfx::RectF>& boxes,
                                    ConfinePointerCallback confined) {
  confine_sink_.Run(boxes,
                    base::BindPostTaskToCurrentDefault(std::move(confined)));
}

// Nothing is sent, for WarpPointer's reason.
void ControlChannel::PointerPosition(PointerPositionCallback answer) {
  std::move(answer).Run(DeskPointer::Get().Now().at);
}

// Nothing reaches the compositor, for WarpPointer's reason. A page that starts
// to watch hears where the pointer is at once, so it need not wait for a move.
void ControlChannel::WatchPointer(bool watching) {
  pointer_watched_ = watching;
  if (watching && client_.is_bound()) {
    told_pointer_ = DeskPointer::Get().Now().at;
    client_->PointerMoved(told_pointer_);
  }
}

// Nothing is sent, for WarpPointer's reason: the compositor does not swap
// shells. What the page says goes to the `load_shell` waiting on it.
void ControlChannel::ShellRan(const std::string& serial) {
  ShellReports::Get().Heard(serial, std::nullopt);
}

void ControlChannel::ShellFailed(const std::string& serial,
                                 const std::string& why) {
  ShellReports::Get().Heard(serial, why);
}

void ControlChannel::CloseApp(const std::string& app_id) {
  SendMessage(ForApp("close_app", app_id));
}

void ControlChannel::TakeOver(const std::string& app_id) {
  SendMessage(ForApp("take_over", app_id));
}

void ControlChannel::GiveBack(const std::string& app_id) {
  SendMessage(ForApp("give_back", app_id));
}

void ControlChannel::AnswerAgent(const std::string& seat,
                                 const std::string& app_id,
                                 bool hand_over) {
  SendMessage(wire::WriteLine(wire::ChromeLineAnswerAgent{
      .hand_over = hand_over, .seat = seat, .window = app_id}));
}

void ControlChannel::SetAppBounds(const std::string& app_id,
                                  double x,
                                  double y,
                                  double width,
                                  double height) {
  base::DictValue message = ForApp("set_app_bounds", app_id);
  message.Set("position", Size(x, y));
  message.Set("size", Size(width, height));
  SendMessage(std::move(message));
}

void ControlChannel::SetDesktopSize(double width, double height) {
  base::DictValue message = Typed("set_desktop_size");
  message.Set("size", Size(width, height));
  SendMessage(std::move(message));
}

void ControlChannel::SetDevicePixelRatio(double ratio) {
  base::DictValue message = Typed("set_device_pixel_ratio");
  message.Set("ratio", ratio);
  SendMessage(std::move(message));
}

// THE ONE MEMBER THAT RELAYS A DECISION rather than a measurement or a
// request. What goes down this socket is the theme the user just picked, and
// what comes back up is `theme` to every chrome -- including this one, which
// is how a page comes to repaint without believing its own click.
//
// Through the wire name for the reason `AppCursor` goes through one on the way
// in: the only mapping in either direction is the X-macro in
// components/domicile/common/theme.h, so the list stays singular and is the
// one generated from `domicile_protocol::Theme`.
void ControlChannel::SetTheme(mojom::Theme theme) {
  base::DictValue message = Typed("set_theme");
  message.Set("theme", std::string(ThemeToWire(theme)));
  SendMessage(std::move(message));
}

// THE ONE MEMBER HERE THAT CARRIES A SECRET, and the only thing this method
// does about it is not say it. There is no log line and no error string with the
// passphrase in it, here or anywhere below the socket: the compositor's own
// `Passphrase` refuses to print itself, and its frame log names an unlock
// without its field.
//
// Relayed rather than checked. Nothing in this process knows what opens the
// desk, and it must not: the lock is the compositor refusing to inject input
// into the seat, so the verdict belongs where the seat is. What comes back up is
// `locked` to every chrome.
void ControlChannel::Unlock(const std::string& passphrase) {
  base::DictValue message = Typed("unlock");
  message.Set("passphrase", passphrase);
  SendMessage(std::move(message));
}

// Relayed, like Unlock: the lock is the compositor's, and what comes back up is
// `locked` to every chrome.
void ControlChannel::Lock() {
  SendMessage(Typed("lock"));
}

void ControlChannel::ThemeCaptured(mojom::Theme theme) {
  base::DictValue message = Typed("theme_captured");
  message.Set("theme", std::string(ThemeToWire(theme)));
  SendMessage(std::move(message));
}

void ControlChannel::GrabShortcut(mojom::ShortcutPtr shortcut,
                                  bool while_inhibited) {
  // Recorded here, not relayed. A browser window is a `<webview>` whose page
  // is a guest; DOM focus moves into it, and its keys reach neither the
  // shell's document nor -- since the shell is what forwards them -- the
  // compositor. This process is the only layer above a focused guest, so the
  // set lives here and `WebViewGuest::PreHandleKeyboardEvent` matches against
  // it.
  ShortcutRegistry::Get().Grab(
      channel_,
      Chord{shortcut->keycode, shortcut->alt, shortcut->ctrl, shortcut->shift,
            shortcut->meta},
      while_inhibited);
}

void ControlChannel::UngrabShortcut(mojom::ShortcutPtr shortcut) {
  ShortcutRegistry::Get().Ungrab(
      channel_, Chord{shortcut->keycode, shortcut->alt, shortcut->ctrl,
                      shortcut->shift, shortcut->meta});
}

void ControlChannel::GrabGesture(mojom::GestureGrabPtr grab) {
  // Recorded here, not relayed, for GrabShortcut's reason: the platform
  // recognizes gestures in this process, and the compositor never sees them.
  DeskGestures::Get().Grab(gestures_, GestureGrabFromMojo(*grab));
}

void ControlChannel::UngrabGesture(mojom::GestureGrabPtr grab) {
  DeskGestures::Get().Ungrab(gestures_, GestureGrabFromMojo(*grab));
}

void ControlChannel::GrabModifierTap(mojom::TapModifier modifier,
                                     bool while_inhibited,
                                     base::TimeDelta longest) {
  // Recorded here, for GrabGesture's reason: aura sees every key in this
  // process, and a modifier alone means nothing to the compositor.
  DeskModifierTaps::Get().Grab(taps_, TapModifierFromMojo(modifier),
                               while_inhibited, longest);
}

void ControlChannel::UngrabModifierTap(mojom::TapModifier modifier) {
  DeskModifierTaps::Get().Ungrab(taps_, TapModifierFromMojo(modifier));
}

void ControlChannel::SetKeyboardWindowInhibits(bool inhibits) {
  // Recorded here, for GrabGesture's reason.
  DeskGestures::Get().SetInhibited(gestures_, inhibits);
  DeskModifierTaps::Get().SetInhibited(taps_, inhibits);
}

void ControlChannel::PointerMotion(const std::string& app_id,
                                   double x,
                                   double y,
                                   bool moved) {
  base::DictValue message = ForApp("pointer_motion", app_id);
  message.Set("x", x);
  message.Set("y", y);
  message.Set("moved", moved);
  SendMessage(std::move(message));
}

void ControlChannel::PointerRelative(const std::string& app_id,
                                     double dx,
                                     double dy,
                                     double dx_unaccel,
                                     double dy_unaccel) {
  base::DictValue message = ForApp("pointer_relative", app_id);
  message.Set("dx", dx);
  message.Set("dy", dy);
  message.Set("dx_unaccel", dx_unaccel);
  message.Set("dy_unaccel", dy_unaccel);
  SendMessage(std::move(message));
}

void ControlChannel::PointerConstrained(const std::string& app_id,
                                        bool active) {
  base::DictValue message = ForApp("pointer_constrained", app_id);
  message.Set("active", active);
  SendMessage(std::move(message));
}

void ControlChannel::PointerLeave(const std::string& app_id) {
  SendMessage(ForApp("pointer_leave", app_id));
}

void ControlChannel::PointerButton(const std::string& app_id,
                                   uint32_t button,
                                   bool pressed) {
  base::DictValue message = ForApp("pointer_button", app_id);
  message.Set("button", static_cast<int>(button));
  message.Set("pressed", pressed);
  SendMessage(std::move(message));
}

void ControlChannel::PointerPinch(const std::string& app_id,
                                  mojom::PinchPtr pinch) {
  base::DictValue message = ForApp("pointer_pinch", app_id);
  message.Set("device", static_cast<double>(pinch->device));
  message.Set("time", static_cast<double>(pinch->time));
  switch (pinch->phase) {
    case mojom::PinchPhase::kBegin:
      message.Set("phase", "begin");
      message.Set("fingers", static_cast<double>(pinch->fingers));
      break;
    case mojom::PinchPhase::kUpdate:
      message.Set("phase", "update");
      message.Set("dx", pinch->dx);
      message.Set("dy", pinch->dy);
      message.Set("scale", pinch->scale);
      message.Set("rotation", pinch->rotation);
      break;
    case mojom::PinchPhase::kEnd:
      message.Set("phase", "end");
      message.Set("canceled", pinch->canceled);
      break;
  }
  // base::Value's integer is signed, but the Wayland clock is uint32. Keep
  // whole-valued doubles as integer JSON tokens so Rust can read all 32 bits.
  std::string line;
  CHECK(base::JSONWriter::WriteWithOptions(
      message, base::JSONWriter::OPTIONS_OMIT_DOUBLE_TYPE_PRESERVATION, &line));
  Send(line);
}

void ControlChannel::Touch(const std::string& app_id, mojom::TouchPtr touch) {
  base::DictValue message = ForApp("touch", app_id);
  message.Set("time", static_cast<double>(touch->time));
  switch (touch->phase) {
    case mojom::TouchPhase::kDown:
    case mojom::TouchPhase::kMotion:
      message.Set("phase",
                  touch->phase == mojom::TouchPhase::kDown ? "down" : "motion");
      message.Set("id", touch->id);
      message.Set("x", touch->x);
      message.Set("y", touch->y);
      break;
    case mojom::TouchPhase::kUp:
      message.Set("phase", "up");
      message.Set("id", touch->id);
      break;
    case mojom::TouchPhase::kCancel:
      message.Set("phase", "cancel");
      break;
  }
  // As for a pinch: the Wayland clock is uint32, which base::Value's int is
  // not, so whole doubles go out as integer tokens.
  std::string line;
  CHECK(base::JSONWriter::WriteWithOptions(
      message, base::JSONWriter::OPTIONS_OMIT_DOUBLE_TYPE_PRESERVATION, &line));
  Send(line);
}

void ControlChannel::Drag(const std::string& app_id,
                          mojom::DragPhase phase,
                          double x,
                          double y) {
  // What a drag carries goes ahead of its first step over a window. The
  // compositor keeps it, for a drag that leaves and comes back. Only a motion
  // takes it: the end of one drag can come after the next one started.
  if (phase == mojom::DragPhase::kMotion) {
    if (std::optional<base::ListValue> items = TakePageDragItems()) {
      base::DictValue contents = Typed("drag_contents");
      contents.Set("items", std::move(*items));
      SendMessage(std::move(contents));
    }
  }
  base::DictValue message = ForApp("drag", app_id);
  switch (phase) {
    case mojom::DragPhase::kMotion:
      message.Set("phase", "motion");
      message.Set("x", x);
      message.Set("y", y);
      break;
    case mojom::DragPhase::kLeave:
      message.Set("phase", "leave");
      break;
    case mojom::DragPhase::kDrop:
      message.Set("phase", "drop");
      break;
  }
  SendMessage(std::move(message));
}

void ControlChannel::PointerAxis(const std::string& app_id,
                                 double dx,
                                 double dy,
                                 int32_t v120_x,
                                 int32_t v120_y,
                                 mojom::PointerAxisSource source,
                                 bool stop_x,
                                 bool stop_y) {
  base::DictValue message = ForApp("pointer_axis", app_id);
  message.Set("dx", dx);
  message.Set("dy", dy);
  message.Set("v120_x", v120_x);
  message.Set("v120_y", v120_y);
  switch (source) {
    case mojom::PointerAxisSource::kWheel:
      message.Set("source", "wheel");
      break;
    case mojom::PointerAxisSource::kFinger:
      message.Set("source", "finger");
      break;
    case mojom::PointerAxisSource::kWheelTilt:
      message.Set("source", "wheel_tilt");
      break;
    case mojom::PointerAxisSource::kContinuous:
      message.Set("source", "continuous");
      break;
  }
  message.Set("stop_x", stop_x);
  message.Set("stop_y", stop_y);
  SendMessage(std::move(message));
}

void ControlChannel::Send(const std::string& json_line) {
  pending_.push_back(json_line);
  if (connected_) {
    FlushQueue();
  }
}

void ControlChannel::FlushQueue() {
  if (!connected_ || writing_ || pending_.empty()) {
    return;
  }
  Write();
}

void ControlChannel::Write() {
  int result;
  do {
    if (!writing_) {
      write_buffer_ = pending_.front() + "\n";
      pending_.erase(pending_.begin());
      write_offset_ = 0;
      writing_ = true;
    }
    auto remaining = base::MakeRefCounted<net::StringIOBuffer>(
        write_buffer_.substr(write_offset_));
    result = socket_->Write(
        remaining.get(), remaining->size(),
        base::BindOnce(&ControlChannel::OnWrite, weak_factory_.GetWeakPtr()),
        MISSING_TRAFFIC_ANNOTATION);
  } while (result != net::ERR_IO_PENDING && Wrote(result));
}

void ControlChannel::OnWrite(int result) {
  if (Wrote(result)) {
    Write();
  }
}

bool ControlChannel::Wrote(int result) {
  if (result < 0) {
    // The compositor is gone, and its hang-up is read next. The line goes to
    // the next one whole -- see OnHungUp.
    LOG(WARNING) << "domicile: control channel write failed: "
                 << net::ErrorToString(result);
    RequeueTheLineInFlight();
    return false;
  }
  write_offset_ += static_cast<size_t>(result);
  writing_ = write_offset_ < write_buffer_.size();
  return writing_ || !pending_.empty();
}

// A line the old compositor never finished reading goes to the next one whole:
// none of it reached that one. Without its newline, which Write adds.
void ControlChannel::RequeueTheLineInFlight() {
  pending_.insert(pending_.begin(),
                  write_buffer_.substr(0, write_buffer_.size() - 1));
  writing_ = false;
}

// With no page to hear it, nobody handles the chord: the keys after it go.
void ControlChannel::DeliverShortcut(Chord chord, uint64_t serial) {
  if (!client_) {
    TellDeskFocus({.kind = DeskFocusLine::Kind::kEventHandled,
                   .serial = serial});
    return;
  }
  client_->ShortcutPressed(mojom::Shortcut::New(chord.keycode, chord.alt,
                                                chord.ctrl, chord.shift,
                                                chord.meta),
                           serial);
}

void ControlChannel::DeliverGesture(const ui::NativeGesture& gesture,
                                    uint64_t serial) {
  if (client_) {
    client_->GesturePerformed(
        mojom::Gesture::New(
            GestureKindToMojo(gesture.kind), GesturePhaseToMojo(gesture.phase),
            gesture.fingers, gesture.dx, gesture.dy, gesture.scale,
            gesture.rotation, gesture.canceled,
            GestureEdgeToMojo(gesture.edge)),
        serial);
  }
}

void ControlChannel::DeliverModifierTap(TapModifier modifier,
                                        base::TimeDelta held,
                                        uint64_t serial) {
  if (client_) {
    client_->ModifierTapped(TapModifierToMojo(modifier), held, serial);
  }
}

void ControlChannel::ForwardGesture(const ui::NativeGesture& gesture) {
  if (!connected_) {
    return;
  }
  const bool swipe = gesture.kind == ui::NativeGestureKind::kSwipe;
  CHECK(swipe || gesture.kind == ui::NativeGestureKind::kHold);
  base::DictValue message = Typed(swipe ? "pointer_swipe" : "pointer_hold");
  switch (gesture.phase) {
    case ui::NativeGesturePhase::kBegin:
      message.Set("phase", "begin");
      message.Set("fingers", static_cast<int>(gesture.fingers));
      break;
    case ui::NativeGesturePhase::kUpdate:
      // A hold has no updates to give.
      if (!swipe) {
        return;
      }
      message.Set("phase", "update");
      message.Set("dx", gesture.dx);
      message.Set("dy", gesture.dy);
      break;
    case ui::NativeGesturePhase::kEnd:
      message.Set("phase", "end");
      message.Set("canceled", gesture.canceled);
      break;
  }
  SendMessage(std::move(message));
}

void ControlChannel::DeliverRelease(Chord chord) {
  if (client_) {
    client_->ShortcutReleased(mojom::Shortcut::New(
        chord.keycode, chord.alt, chord.ctrl, chord.shift, chord.meta));
  }
}

void ControlChannel::DeliverModifiers(Modifiers modifiers) {
  if (client_) {
    client_->Modifiers(modifiers.alt, modifiers.ctrl, modifiers.shift,
                       modifiers.meta);
  }
}

void ControlChannel::SomebodyIsHere(const std::string& input,
                                    ActivityKind kind) {
  if (connected_) {
    base::DictValue message = Typed("activity");
    message.Set("input", input);
    message.Set("kind", ActivityKindName(kind));
    SendMessage(std::move(message));
  }
}

void ControlChannel::FaultFound(const std::string& what) {
  base::DictValue message = Typed("engine_fault");
  message.Set("what", what);
  SendMessage(std::move(message));
}

void ControlChannel::DeskPointerMoved(const DeskPointerAt& at) {
  // Before the compositor's check: the page hears the pointer whether or not
  // the compositor is connected. Not when only the windows under it changed.
  if (pointer_watched_ && client_.is_bound() && at.at != told_pointer_) {
    told_pointer_ = at.at;
    client_->PointerMoved(at.at);
  }
  if (!connected_) {
    return;
  }
  const auto point = [](const gfx::PointF& xy) {
    base::ListValue list;
    list.Append(static_cast<double>(xy.x()));
    list.Append(static_cast<double>(xy.y()));
    return list;
  };
  base::DictValue message = Typed("desk_pointer");
  if (at.at) {
    message.Set("at", point(*at.at));
  }
  if (!at.windows.empty()) {
    base::ListValue windows;
    for (const PointerOverWindow& over : at.windows) {
      windows.Append(
          base::DictValue().Set("id", over.id).Set("at", point(over.fraction)));
    }
    message.Set("windows", std::move(windows));
  }
  SendMessage(std::move(message));
}

void ControlChannel::DeskCursorChanged(const ui::DeskCursorImage& image) {
  if (connected_) {
    SendMessage(DeskCursorMessage(image));
  }
}

void ControlChannel::SendTextField(const ui::DeskTextField& field) {
  if (connected_) {
    SendMessage(TextInputMessage(field));
  }
}

void ControlChannel::SendKeyForInputMethod(uint32_t evdev_code, bool pressed) {
  if (connected_) {
    SendMessage(KeyForInputMethodMessage(evdev_code, pressed));
  }
}

void ControlChannel::SendScreenReaderKey(const ui::ScreenReaderKey& key) {
  if (connected_) {
    SendMessage(wire::WriteLine(wire::ChromeLineScreenReaderKey{
        .key = wire::ScreenReaderKey{.keycode = key.keycode,
                                     .keysym = key.keysym,
                                     .released = key.released,
                                     .state = key.state,
                                     .unichar = key.unichar}}));
  }
}

void ControlChannel::ReadLoop() {
  int result;
  do {
    result = socket_->Read(
        read_buffer_.get(), kReadBufferSize,
        base::BindOnce(&ControlChannel::OnRead, weak_factory_.GetWeakPtr()));
  } while (result != net::ERR_IO_PENDING && TakeIn(result));
}

void ControlChannel::OnRead(int result) {
  if (TakeIn(result)) {
    ReadLoop();
  }
}

bool ControlChannel::TakeIn(int result) {
  if (result <= 0) {
    // Zero is the compositor closing the socket, which on this desktop means
    // it went away. Either way there is nothing more to read from this one.
    OnHungUp();
    return false;
  }

  for (const std::string& line : framer_->Take(std::string_view(
           read_buffer_->data(), static_cast<size_t>(result)))) {
    DispatchLine(line, /*from_compositor=*/true);
  }

  return true;
}

void ControlChannel::Track(const wire::HostLine& line) {
  if (const auto* appeared = std::get_if<wire::HostLineAppAppeared>(&line)) {
    open_apps_.insert(appeared->app_id);
  } else if (const auto* placed =
                 std::get_if<wire::HostLinePopupPlaced>(&line)) {
    open_apps_.insert(placed->app_id);
  } else if (const auto* closed =
                 std::get_if<wire::HostLineAppClosed>(&line)) {
    open_apps_.erase(closed->app_id);
  }
}

// THE ONE LINE ON THIS SOCKET THAT IS NOT THE PAGE'S, and one that is handled
// before `client_` is looked at for that reason. What the compositor is
// describing is how this *process* reads a keyboard: without it the browser's
// own KeyboardLayoutEngine has no keymap at all, and a shell is a page nobody
// can type into. See components/domicile/browser/keyboard_layout.h, which is
// where the whole of why lives.
//
// Nothing goes on to the page, and nothing should: the compositor already
// resolves the modifiers against this keymap before it sends them, so a
// document holding 40 kilobytes of xkb has nothing to do with it.
template <>
void ControlChannel::Handle(wire::HostLineKeymap line) {
  keymap_sink_.Run(line.keymap);
}

// NOT THE PAGE'S, for `keymap`'s reason: what it configures is this
// process's profile, which installs the extensions the desk's config names.
// See components/domicile/browser/extension_installer.h. Logged when a site is
// no host, like a line the reader refuses: dropped quietly, the desk would run
// with whatever extensions it had and nothing would say why.
template <>
void ControlChannel::Handle(wire::HostLineExtensions line) {
  std::optional<ExtensionSettingsMap> settings =
      ExtensionSettingsOf(line.settings);
  if (!settings) {
    LOG(ERROR) << "domicile: the compositor sent an `extensions` line whose "
                  "`settings` name a site that is no host. The profile keeps "
                  "the extensions it had.";
    return;
  }
  extensions_sink_.Run(ExtensionList{.web_store = std::move(line.web_store),
                                     .unpacked = std::move(line.unpacked),
                                     .settings = std::move(*settings)});
}

// For this process too, like `extensions`: the desk's browser profiles,
// which the profile this page is in makes into Chrome profiles. See
// chrome/browser/domicile/domicile_browser_profiles.h. Logged when it
// contradicts itself, for `extensions`' reason: dropped quietly, every page
// would open in the profiles it had and nothing would say why.
template <>
void ControlChannel::Handle(wire::HostLineBrowserProfiles line) {
  std::optional<BrowserProfiles> profiles = BrowserProfilesOf(line);
  if (!profiles) {
    LOG(ERROR) << "domicile: the compositor sent a `browser_profiles` line "
                  "that names a default, a private default or a site's "
                  "profile it does not list, or one profile twice. Pages keep "
                  "the profiles they had.";
  } else if (BrowserProfilesSlot().is_null()) {
    // //chrome sets the sink before the shell can bind a channel, so this
    // is an engine built without it, and every page would open in the
    // shell's profile with nothing saying why.
    LOG(ERROR) << "domicile: the compositor sent `browser_profiles` and this "
                  "engine has nowhere to put them. Every page opens in the "
                  "default profile.";
  } else {
    BrowserProfilesSlot().Run(page_, *profiles);
  }
}

// For this process too, like `keymap`: the pages it draws dark. See
// components/domicile/browser/force_dark.h.
template <>
void ControlChannel::Handle(wire::HostLineForceDark line) {
  force_dark_sink_.Run(std::move(line.sites));
}

// For this process too, like `force_dark`: how the browser's profiles check
// spelling. See chrome/browser/domicile/domicile_spellcheck.h.
template <>
void ControlChannel::Handle(wire::HostLineSpellcheck line) {
  if (SpellcheckSlot().is_null()) {
    // //chrome sets the sink before the shell can bind a channel, as
    // `browser_profiles`'.
    LOG(ERROR) << "domicile: the compositor sent `spellcheck` and this "
                  "engine has nowhere to put it. Spelling is checked as it "
                  "was.";
    return;
  }
  SpellcheckSlot().Run(SpellcheckSettings{
      .enabled = line.enabled, .languages = std::move(line.languages)});
}

// THE INPUT METHOD'S, for this process like `keymap`: the compositor is the
// editor of the field focused in it on the desk's input method. See
// ui/base/ime/domicile/desk_input_method.h.
template <>
void ControlChannel::Handle(wire::HostLineInputMethod line) {
  ui::DeskInputMethod::Get().SetComposing(line.composing);
}

// A SCREEN READER'S, for this process like `keymap`: no page learns that there
// is one. See ui/events/domicile/screen_reader_keys.h.
template <>
void ControlChannel::Handle(wire::HostLineScreenReaderGrabs line) {
  ui::ScreenReaderGrabs grabs;
  grabs.watched = line.watched;
  grabs.grabbed = line.grabbed;
  grabs.modifiers = std::move(line.modifiers);
  for (const auto& [keysym, state] : line.keystrokes) {
    grabs.keystrokes.emplace_back(keysym, state);
  }
  ui::ScreenReaderKeys::Get().SetGrabs(std::move(grabs));
}

// AN AGENT SEAT'S, for this process like `keymap`: the compositor hands the
// browser an agent's input over the shell's page, which the browser delivers
// to the page under it. Every page's channel hears it, and the sink keeps the
// first of each serial. Nothing goes on to the page: the shell sees an agent
// only through `seats`. See chrome/browser/domicile/domicile_agent_input.h.
template <>
void ControlChannel::Handle(wire::HostLineAgentInput line) {
  if (AgentInputSlot().is_null()) {
    // //chrome sets the sink before the shell can bind a channel, as
    // `spellcheck`'s.
    LOG(ERROR) << "domicile: the compositor sent `agent_input` and this "
                  "engine has nowhere to put it.";
    return;
  }
  AgentInputSlot().Run(
      AgentInputOf(line),
      base::BindPostTask(base::SequencedTaskRunner::GetCurrentDefault(),
                         base::BindRepeating(&ControlChannel::SendMessage,
                                             weak_factory_.GetWeakPtr())));
}

// The input method's too: what was composed in the field focused on the desk's
// input method. Every page's channel hears these, and the desk's input method
// keeps the first of each serial. Nothing goes on to the page: what was
// composed reaches it as typing.
template <>
void ControlChannel::Handle(wire::HostLineComposition line) {
  HeardComposition heard = CompositionOf(line);
  ui::DeskInputMethod::Get().Compose(heard.serial,
                                     std::move(heard.composition));
}

template <>
void ControlChannel::Handle(wire::HostLineKeyPassed line) {
  const PassedKey passed = PassedKeyOf(line);
  ui::DeskInputMethod::Get().PassKey(passed.serial, passed.evdev_code,
                                     passed.pressed);
}

template <>
void ControlChannel::Handle(wire::HostLineWelcome line) {
  if (std::cmp_not_equal(line.protocol_version, kProtocolVersion)) {
    LOG(ERROR) << "domicile: the compositor speaks protocol version "
               << line.protocol_version << " and this engine speaks "
               << kProtocolVersion
               << ". They were built from different revisions; the desktop "
                  "will misbehave in ways that look like bugs.";
  }
}

// A null title is a window saying it has no name, not a malformed line.
template <>
void ControlChannel::Handle(wire::HostLineAppTitled line) {
  client_->AppTitled(line.app_id, line.title.value_or(std::string()));
}

template <>
void ControlChannel::Handle(wire::HostLineAppDesktopId line) {
  client_->AppDesktopId(line.app_id, line.desktop_id);
}

template <>
void ControlChannel::Handle(wire::HostLineAppInhibitsShortcuts line) {
  TellDeskFocus({.kind = DeskFocusLine::Kind::kInhibits,
                 .window = line.app_id,
                 .inhibits = line.inhibits});
  client_->AppInhibitsShortcuts(line.app_id, line.inhibits);
}

// The desktop id is null when the client set none, like the title. A window
// that opened is an input: the page's ask for its keys answers it, so a press
// before it does not make that ask stale. One heard again on hello is none.
template <>
void ControlChannel::Handle(wire::HostLineAppAppeared line) {
  const bool already_open = line.already_open.value_or(false);
  const uint64_t serial = already_open ? 0 : ShellEvent();
  client_->AppAppeared(line.app_id, line.title.value_or(std::string()),
                       line.desktop_id.value_or(std::string()), line.size[0],
                       line.size[1], line.dialog, line.client_frame,
                       OwnerOf(std::move(line.owner)), line.toplevel_id,
                       line.frame.value_or(0),
                       line.transient_for.value_or(std::string()),
                       already_open, serial);
}

template <>
void ControlChannel::Handle(wire::HostLineBrowserToplevelIds line) {
  client_->BrowserToplevelIds(line.toplevel_ids);
}

template <>
void ControlChannel::Handle(wire::HostLineAppMinSize line) {
  client_->AppMinSize(line.app_id, line.size[0], line.size[1]);
}

template <>
void ControlChannel::Handle(wire::HostLineAppMaxSize line) {
  client_->AppMaxSize(line.app_id, line.size[0], line.size[1]);
}

template <>
void ControlChannel::Handle(wire::HostLinePopupPlaced line) {
  client_->PopupPlaced(line.app_id, line.parent, line.position[0],
                       line.position[1], line.size[0], line.size[1], line.grab,
                       FramesOf(std::move(line.frames)));
}

template <>
void ControlChannel::Handle(wire::HostLineAppResized line) {
  client_->AppResized(line.app_id, line.size[0], line.size[1]);
}

// Null is a window that is no dialog, as a null title is one with no name.
template <>
void ControlChannel::Handle(wire::HostLineAppTransientFor line) {
  client_->AppTransientFor(line.app_id,
                           line.transient_for.value_or(std::string()));
}

// Null is a window with no anchor, as `transient_for` is one with no parent.
template <>
void ControlChannel::Handle(wire::HostLineAppAnchored line) {
  client_->AppAnchored(line.app_id, line.anchor.value_or(std::string()));
}

template <>
void ControlChannel::Handle(wire::HostLineAppLaunchedFrom line) {
  client_->AppLaunchedFrom(line.app_id, line.from);
}

template <>
void ControlChannel::Handle(wire::HostLineAppUrgent line) {
  client_->AppUrgent(line.app_id, line.urgent);
}

template <>
void ControlChannel::Handle(wire::HostLineAppClosed line) {
  TellDeskFocus({.kind = DeskFocusLine::Kind::kClosed, .window = line.app_id});
  client_->AppClosed(line.app_id, ShellEvent());
}

// A cursor the client drew itself is passed on as the compositor encoded it;
// the page's cursor decodes it, as it does any CSS cursor image. The shape is
// one of a closed set the reader has already checked: an unknown name is a
// compositor newer than this engine, and the one thing that must not happen is
// a shape being invented for it. See components/domicile/common/cursor_shape.h.
template <>
void ControlChannel::Handle(wire::HostLineAppCursor line) {
  mojom::AppCursorImagePtr image;
  if (line.image) {
    image = mojom::AppCursorImage::New(std::move(line.image->png),
                                       line.image->hotspot[0],
                                       line.image->hotspot[1],
                                       line.image->scale);
  }
  client_->AppCursor(
      line.app_id,
      MojomOf(line.cursor, &CursorShapeFromWire<mojom::CursorShape>),
      std::move(image));
}

// No constraint is `null`; no region is the whole window.
template <>
void ControlChannel::Handle(wire::HostLineAppPointerConstraint line) {
  std::optional<mojom::PointerConstraint> constraint;
  if (line.constraint) {
    switch (*line.constraint) {
      case wire::PointerConstraint::kLock:
        constraint = mojom::PointerConstraint::kLock;
        break;
      case wire::PointerConstraint::kConfine:
        constraint = mojom::PointerConstraint::kConfine;
        break;
    }
  }
  std::optional<std::vector<gfx::RectF>> region;
  if (line.region) {
    region.emplace();
    for (const wire::SurfaceRect& box : *line.region) {
      // A box that is not one is a compositor bug, so the line is dropped
      // rather than read as some other region.
      if (box.width < 0 || box.height < 0) {
        LOG(ERROR) << "domicile: the compositor sent a pointer region box "
                      "with a negative side; dropped.";
        return;
      }
      region->emplace_back(box.x, box.y, box.width, box.height);
    }
  }
  client_->AppPointerConstraint(line.app_id, constraint, std::move(region));
}

template <>
void ControlChannel::Handle(wire::HostLineAppPresented line) {
  client_->AppPresented(line.app_id);
}

template <>
void ControlChannel::Handle(wire::HostLineAppSuspended line) {
  client_->AppSuspended(line.app_id, line.suspended);
}

// `logo` is what Wayland calls the key the web calls Meta.
template <>
void ControlChannel::Handle(wire::HostLineModifiers line) {
  DeliverModifiers(Modifiers{line.alt, line.ctrl, line.shift, line.logo});
}

// Sent on even when it lists none, because an empty desktop is an answer: a
// page told nothing and a page told there are no screens are different
// states, and only the second can be rendered.
template <>
void ControlChannel::Handle(wire::HostLineDisplays line) {
  std::vector<mojom::DisplayInfoPtr> displays;
  displays.reserve(line.displays.size());
  for (wire::DisplayInfo& display : line.displays) {
    displays.push_back(mojom::DisplayInfo::New(
        std::move(display.name), display.position[0], display.position[1],
        display.size[0], display.size[1], display.scale, display.mode[0],
        display.mode[1], display.refresh_mhz,
        std::string(wire::NameOf(display.adaptive_sync)),
        std::string(wire::NameOf(display.hdr)), display.peak_luminance,
        display.sdr_white,
        MojomOf(display.transform,
                &DisplayTransformFromWire<mojom::DisplayTransform>)));
  }
  client_->Displays(std::move(displays));
}

// Sent on even when it is empty, for the reason `displays` is: a query that
// matched nothing is an answer, and a launcher that never heard one would
// wait for a line the compositor has already sent.
template <>
void ControlChannel::Handle(wire::HostLineFoundFiles line) {
  client_->Files(line.query, std::move(line.files), line.matched,
                 line.indexing);
}

template <>
void ControlChannel::Handle(wire::HostLineTheme line) {
  client_->ThemeChanged(MojomOf(line.theme, &ThemeFromWire<mojom::Theme>));
}

template <>
void ControlChannel::Handle(wire::HostLineWindowsTheme line) {
  const mojom::Theme theme = MojomOf(line.theme, &ThemeFromWire<mojom::Theme>);
  // The engine's own color scheme, which is what a site's
  // `prefers-color-scheme` reads. Here rather than on `theme`, because the
  // shell captures the frame its wipe starts from in between: a site turned on
  // `theme` would be in that frame already turned.
  theme_sink_.Run(theme);
  client_->WindowsThemeChanged(theme);
}

// Only the accent may be absent: that is the config leaving it to the shell.
template <>
void ControlChannel::Handle(wire::HostLineAppearance line) {
  // The pointer's theme stops in this process, which draws the pointer on a
  // tty. Absent is Chromium's own art; a theme of no size is refused, as is
  // hiding the pointer after no time at all.
  if ((line.cursor && line.cursor->size < 1) ||
      (line.cursor_hiding && line.cursor_hiding->after_ms &&
       *line.cursor_hiding->after_ms < 1)) {
    LOG(ERROR) << "domicile: the compositor sent an `appearance` with a "
                  "pointer of no size, or one hidden after no time; dropped.";
    return;
  }
  std::optional<ui::DeskCursorTheme> cursor_theme;
  if (line.cursor) {
    cursor_theme = ui::DeskCursorTheme{.name = std::move(line.cursor->name),
                                       .size = line.cursor->size};
  }
  // When to hide the pointer stops here too. Absent never hides it.
  PointerHidingSettings hiding;
  if (line.cursor_hiding) {
    hiding = PointerHidingSettings{
        .after = line.cursor_hiding->after_ms
                     ? std::make_optional(
                           base::Milliseconds(*line.cursor_hiding->after_ms))
                     : std::nullopt,
        .when_typing = line.cursor_hiding->when_typing};
  }
  cursor_theme_sink_.Run(std::move(cursor_theme));
  DeskPointerHiding::Get().Set(hiding);
  client_->AppearanceChanged(std::move(line.accent_color), line.high_contrast,
                             line.reduced_motion);
}

// Sent on even when it is empty, for the reason `displays` and `files` are: a
// desktop nothing has been copied on is an answer.
template <>
void ControlChannel::Handle(wire::HostLineClipboard line) {
  std::vector<mojom::ClipboardEntryPtr> entries;
  entries.reserve(line.entries.size());
  for (wire::ClipboardEntry& entry : line.entries) {
    entries.push_back(mojom::ClipboardEntry::New(
        entry.id, entry.image, std::move(entry.preview),
        entry.thumbnail.value_or(std::string()), entry.current));
  }
  client_->Clipboard(std::move(entries));
}

// Sent on even when empty, as the clipboard is: no agent is an answer.
template <>
void ControlChannel::Handle(wire::HostLineSeats line) {
  if (AgentHoldsSlot().is_null()) {
    // //chrome sets the sink before the shell can bind a channel, as
    // `agent_input`'s.
    LOG(ERROR) << "domicile: the compositor sent `seats` and this engine has "
                  "nowhere to put what they hold.";
  } else {
    AgentHolds holds;
    for (const wire::AgentSeat& seat : line.seats) {
      holds[seat.id] = seat.holds;
    }
    AgentHoldsSlot().Run(
        std::move(holds),
        base::BindPostTask(base::SequencedTaskRunner::GetCurrentDefault(),
                           base::BindRepeating(&ControlChannel::SendMessage,
                                               weak_factory_.GetWeakPtr())));
  }
  std::vector<mojom::AgentSeatPtr> seats;
  seats.reserve(line.seats.size());
  for (wire::AgentSeat& seat : line.seats) {
    std::optional<gfx::PointF> pointer;
    if (seat.pointer) {
      pointer = gfx::PointF((*seat.pointer)[0], (*seat.pointer)[1]);
    }
    mojom::WindowAskPtr asking;
    if (seat.asking) {
      asking = mojom::WindowAsk::New(std::move(seat.asking->window),
                                     std::move(seat.asking->why));
    }
    seats.push_back(mojom::AgentSeat::New(
        std::move(seat.id), std::move(seat.name), pointer,
        std::move(seat.focused), std::move(seat.holds), std::move(seat.taken),
        std::move(asking)));
  }
  client_->Seats(std::move(seats));
}

// The picture and the menu are optional -- the compositor leaves them out for
// an item with none -- and are carried as empty. Sent on even when it is
// empty, for `clipboard`'s reason.
template <>
void ControlChannel::Handle(wire::HostLineTray line) {
  std::vector<mojom::TrayItemPtr> items;
  items.reserve(line.items.size());
  for (wire::TrayItem& item : line.items) {
    items.push_back(mojom::TrayItem::New(
        std::move(item.id), std::move(item.title),
        item.icon.value_or(std::string()), std::move(item.bus),
        item.menu.value_or(std::string()), item.item_is_menu));
  }
  client_->Tray(std::move(items));
}

// The picture, the timeout and the browser window are optional -- the
// compositor leaves out a picture it could not draw, a timeout left to the
// shell, and the window of anything no browser window's page sent -- and are
// carried as empty, -1 and empty. Sent on even when it is empty, for
// `clipboard`'s reason.
template <>
void ControlChannel::Handle(wire::HostLineNotifications line) {
  std::vector<mojom::NotificationPtr> items;
  items.reserve(line.items.size());
  for (wire::Notification& item : line.items) {
    std::vector<mojom::NotificationActionPtr> actions;
    for (wire::NotificationAction& action : item.actions) {
      actions.push_back(mojom::NotificationAction::New(
          std::move(action.key), std::move(action.label)));
    }
    // One past two billion milliseconds is a month, which is as good as
    // never, and fits the page's int32.
    const int32_t timeout_ms =
        item.timeout_ms
            ? static_cast<int32_t>(std::min<uint32_t>(*item.timeout_ms,
                                                      2'000'000'000u))
            : -1;
    items.push_back(mojom::Notification::New(
        item.id, std::move(item.app_name), std::move(item.summary),
        std::move(item.body), item.icon.value_or(std::string()),
        std::string(wire::NameOf(item.urgency)), std::move(actions),
        item.clickable, timeout_ms, static_cast<double>(item.time),
        item.browser_window.value_or(std::string())));
  }
  client_->Notifications(std::move(items));
}

template <>
void ControlChannel::Handle(wire::HostLineIdle line) {
  client_->Idle(line.idle);
}

template <>
void ControlChannel::Handle(wire::HostLineLocked line) {
  // Written down before the page hears it, so the home is shut to
  // domicile://home/ no later than the page learns the desk is locked.
  DeskLock::Set(line.locked);
  // And the shell page's focus owner hears it before the page does, so no
  // browser window's page keeps the keys at a locked desk.
  if (!DeskLockedSlot().is_null()) {
    DeskLockedSlot().Run(page_, line.locked);
  }
  client_->Locked(line.locked);
}

// No app means the chrome itself has focus, which is a state rather than a
// missing field.
template <>
void ControlChannel::Handle(wire::HostLineFocusChanged line) {
  TellDeskFocus({.kind = DeskFocusLine::Kind::kCompositorFocused,
                 .window = line.app_id.value_or(std::string())});
  client_->FocusChanged(line.app_id.value_or(std::string()));
}

template <>
void ControlChannel::Handle(wire::HostLineFocusRequested line) {
  client_->FocusRequested(line.app_id);
}

void ControlChannel::DispatchLine(const std::string& line,
                                  bool from_compositor) {
  if (line.empty()) {
    return;
  }

  std::optional<base::DictValue> parsed =
      base::JSONReader::ReadDict(line, base::JSON_PARSE_RFC);
  if (!parsed) {
    LOG(ERROR) << "domicile: control channel sent a line that is not a JSON "
                  "object; dropped.";
    return;
  }
  const base::DictValue& message = *parsed;
  const std::string* type = message.FindString("type");
  if (!type) {
    return;
  }
  if (from_compositor) {
    calls_.Heard(message);
    // Counted as it arrives, not as the page hears it, which may wait for
    // SetClient.
    if (IsConfigChangeAnswer(*type)) {
      if (config_changes_unanswered_ == 0) {
        LOG(ERROR) << "domicile: the compositor answered a config change the "
                      "page never made; the page's answers are out of step.";
      } else {
        --config_changes_unanswered_;
      }
    }
  }

  // The rest of what the generated reader reads (`host_lines.h`). A line that
  // is not what the protocol's schema says is said, not dropped quietly: the
  // compositor and this engine read one schema, so it is a bug on one side.
  // A key the schema does not name is a newer compositor's, and is ignored.
  if (wire::ReadsHostLine(*type)) {
    base::expected<wire::HostLine, std::string> read =
        wire::ReadHostLine(message);
    if (!read.has_value()) {
      LOG(ERROR) << "domicile: the compositor sent a `" << *type
                 << "` this engine cannot read (" << read.error()
                 << "); dropped.";
      return;
    }
    if (from_compositor) {
      Track(*read);
    }
    // What is relayed to the page waits for the page to give this channel
    // somewhere. Until then it is held: the compositor answers `hello` with
    // the desk's state, and that answer can arrive before the page's
    // SetClient does. SetClient replays it.
    if (!client_ && !ForThisProcess(*read)) {
      held_.push_back(line);
      return;
    }
    std::visit([this](auto&& read_line) { Handle(std::move(read_line)); },
               std::move(*read));
    return;
  }

  // Everything below is relayed to the page as it arrived, so it is held
  // until SetClient for the reason the lines above are.
  if (!client_) {
    held_.push_back(line);
    return;
  }

  // Relayed as it arrived, like `shell_config`: the page parses it.
  if (IsSystemAnswer(*type)) {
    client_->System(line);
    return;
  }

  // Relayed as it arrived, like a system call's answer: the page parses it.
  if (IsConfigChangeAnswer(*type)) {
    client_->ConfigOverrides(line);
    return;
  }

  // Relayed as it arrived: the page parses each request's body.
  if (*type == "portal_requests") {
    client_->PortalRequests(line);
    return;
  }

  if (*type == "shell_config") {
    // RELAYED AS THE LINE IT ARRIVED AS, and read no further than `type`: the
    // renderer half of DomicileHost reads its keys -- see
    // ControlChannelClient::ShellConfig -- and a field picked out here would be
    // a second reader of that shape. The parse above has already refused a
    // line that is not a JSON object.
    client_->ShellConfig(line);
    return;
  }

  // What is left is the bands and copy-path protocol -- place_portal,
  // render_band, app_composited and their kin. Deliberately not implemented:
  // docs/architecture/ENGINE-FORK.md lists them under what the fork scraps,
  // because layout positions the layer now and the page has stopped reporting
  // where its own boxes are. Cementing them here would make a dying protocol
  // cost an engine release to remove.
}

void SetBrowserProfilesSink(BrowserProfilesSink sink) {
  CHECK(BrowserProfilesSlot().is_null() || sink.is_null());
  BrowserProfilesSlot() = std::move(sink);
}

void SetAgentInputSink(AgentInputSink sink) {
  CHECK(AgentInputSlot().is_null() || sink.is_null());
  AgentInputSlot() = std::move(sink);
}

void SetAgentHoldsSink(AgentHoldsSink sink) {
  CHECK(AgentHoldsSlot().is_null() || sink.is_null());
  AgentHoldsSlot() = std::move(sink);
}

void SetDeskFocusSink(DeskFocusSink sink) {
  CHECK(DeskFocusSlot().is_null() || sink.is_null());
  DeskFocusSlot() = std::move(sink);
}

// static
// The newest: a reloading shell's new channel can bind before the old one
// goes.
ControlChannel* ControlChannel::ForPage(const Page& page) {
  const std::vector<ControlChannel*>& channels = LiveChannels();
  for (auto it = channels.rbegin(); it != channels.rend(); ++it) {
    if ((*it)->page_ == page) {
      return *it;
    }
  }
  return nullptr;
}

// static
void ControlChannel::QueueFromOwner(
    const Page& page,
    uint64_t mark,
    base::OnceCallback<void(ControlChannel*)> send) {
  OwnerSendQueue& queue = QueuedOwnerSends();
  base::AutoLock hold(queue.lock);
  queue.sends.push_back(
      OwnerSend{.page = page, .mark = mark, .send = std::move(send)});
}

// static
void ControlChannel::TakeOwnerSends(const Page& page) {
  if (ControlChannel* channel = ForPage(page)) {
    channel->TakeQueuedSends();
  } else {
    TakeQueued(page);
  }
}

void ControlChannel::TakeQueuedSends() {
  if (ForPage(page_) != this) {
    return;
  }
  for (OwnerSend& each : TakeQueued(page_)) {
    owner_sends_.emplace_back(each.mark, std::move(each.send));
  }
  RunOwnerSends();
}

void ControlChannel::InputMark(uint64_t mark) {
  marked_ = std::max(marked_, mark);
  RunOwnerSends();
  TellDeskFocus({.kind = DeskFocusLine::Kind::kInputMarked, .serial = mark});
}

void ControlChannel::RunOwnerSends() {
  while (!owner_sends_.empty() && owner_sends_.front().first <= marked_) {
    base::OnceCallback<void(ControlChannel*)> send =
        std::move(owner_sends_.front().second);
    owner_sends_.pop_front();
    std::move(send).Run(this);
  }
  if (owner_sends_.empty()) {
    mark_overdue_.Stop();
  } else if (!mark_overdue_.IsRunning()) {
    mark_overdue_.Start(FROM_HERE, kMarkTime,
                        base::BindOnce(&ControlChannel::OwnerMarkOverdue,
                                       base::Unretained(this)));
  }
}

void ControlChannel::OwnerMarkOverdue() {
  LOG(WARNING) << "domicile: the shell did not say input mark "
               << owner_sends_.front().first
               << " in time; the keys waiting for it go";
  marked_ = owner_sends_.front().first;
  RunOwnerSends();
}

void ControlChannel::SendFocus(const std::string& app_id) {
  SendMessage(app_id.empty() ? Typed("focus_chrome")
                             : ForApp("focus_app", app_id));
}

void ControlChannel::SendKey(const std::string& app_id,
                             uint32_t keycode,
                             bool pressed,
                             mojom::KeyModifiersPtr modifiers) {
  base::DictValue message = ForApp("key", app_id);
  message.Set("keycode", static_cast<int>(keycode));
  message.Set("pressed", pressed);
  if (modifiers) {
    message.Set("modifiers", base::DictValue()
                                 .Set("alt", modifiers->alt)
                                 .Set("alt_gr", modifiers->alt_gr)
                                 .Set("caps_lock", modifiers->caps_lock)
                                 .Set("ctrl", modifiers->ctrl)
                                 .Set("logo", modifiers->logo)
                                 .Set("num_lock", modifiers->num_lock)
                                 .Set("shift", modifiers->shift));
  }
  SendMessage(std::move(message));
}

void ControlChannel::TellKeyDelivered(const std::string& app_id) {
  if (client_) {
    client_->WindowKeyDelivered(app_id);
  }
}

void ControlChannel::TellFocusRefused(const std::string& app_id) {
  if (client_) {
    client_->FocusRefused(app_id);
  }
}

// The keys after an event the page hears wait until it handled it
// (EventHandled), so they go where it sends the focus in answer.
uint64_t ControlChannel::ShellEvent() {
  const uint64_t serial = DeskSerial::Next();
  TellDeskFocus({.kind = DeskFocusLine::Kind::kShellEvent, .serial = serial});
  return serial;
}

void ControlChannel::EventHandled(uint64_t serial) {
  TellDeskFocus({.kind = DeskFocusLine::Kind::kEventHandled, .serial = serial});
}

void ControlChannel::TellDeskFocus(const DeskFocusLine& line) {
  if (!DeskFocusSlot().is_null()) {
    DeskFocusSlot().Run(page_, line);
  }
}

void SetDeskLockedSink(DeskLockedSink sink) {
  CHECK(DeskLockedSlot().is_null() || sink.is_null());
  DeskLockedSlot() = std::move(sink);
}

void SetSpellcheckSink(SpellcheckSink sink) {
  CHECK(SpellcheckSlot().is_null() || sink.is_null());
  SpellcheckSlot() = std::move(sink);
}

void BindControlChannel(mojo::PendingReceiver<mojom::ControlChannel> receiver,
                        KeymapSink keymap_sink,
                        PointerWarpSink warp_sink,
                        PointerConfineSink confine_sink,
                        ThemeSink theme_sink,
                        ExtensionsSink extensions_sink,
                        CursorThemeSink cursor_theme_sink,
                        ForceDarkSink force_dark_sink,
                        const Page& page) {
  const std::string socket_path =
      base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
          kDomicileControlSocketSwitch);
  if (socket_path.empty()) {
    // No socket means the engine was started without --domicile-control-socket.
    // Dropping the receiver closes the page's end, so a shell finds out rather
    // than talking into a channel that goes nowhere.
    LOG(ERROR) << "domicile: a page asked for the control channel but the "
                  "engine was started without --domicile-control-socket. The "
                  "shell will load and no window will respond.";
    return;
  }
  // Owns itself: it lives until the page drops the pipe or the compositor is
  // declared unreachable.
  new ControlChannel(socket_path, std::move(receiver), std::move(keymap_sink),
                     std::move(warp_sink), std::move(confine_sink),
                     std::move(theme_sink), std::move(extensions_sink),
                     std::move(cursor_theme_sink), std::move(force_dark_sink),
                     page);
}

}  // namespace domicile
