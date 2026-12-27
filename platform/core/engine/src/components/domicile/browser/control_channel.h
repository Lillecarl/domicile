// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_CONTROL_CHANNEL_H_
#define COMPONENTS_DOMICILE_BROWSER_CONTROL_CHANNEL_H_

#include <deque>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "base/memory/scoped_refptr.h"
#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/values.h"
#include "base/timer/timer.h"
#include "components/domicile/browser/agent_input_lines.h"
#include "components/domicile/browser/browser_profiles.h"
#include "components/domicile/browser/desk_activity.h"
#include "components/domicile/browser/desk_faults.h"
#include "components/domicile/browser/desk_gestures.h"
#include "components/domicile/browser/desk_modifier_taps.h"
#include "components/domicile/browser/desk_pointer.h"
#include "components/domicile/browser/extension_installer.h"
#include "components/domicile/browser/line_framer.h"
#include "components/domicile/browser/shortcut_registry.h"
#include "components/domicile/browser/spellcheck_settings.h"
#include "components/domicile/browser/system_call.h"
#include "components/domicile/common/host_lines.h"
#include "components/domicile/mojom/control_channel.mojom.h"
#include "mojo/public/cpp/bindings/message.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "net/base/io_buffer.h"
#include "net/socket/unix_domain_client_socket_posix.h"
#include "ui/base/cursor/domicile/desk_cursor_image.h"
#include "ui/base/cursor/domicile/desk_cursor_theme.h"
#include "ui/base/ime/domicile/desk_input_method.h"
#include "ui/events/domicile/screen_reader_keys.h"
#include "ui/gfx/geometry/rect_f.h"

namespace domicile {

// How a keymap off this channel reaches the engine that decodes keys with it.
//
// A callback rather than a call, because the two ends are on different
// threads: this channel is read on the IO thread and the keyboard layout
// engine belongs to the UI thread, along with every evdev key dispatched
// through it. The binder that constructs a ControlChannel runs on the UI
// thread, so it is the one that can bind SetProcessKeymap to it -- and this
// target stays free of //content, which is where a task runner would otherwise
// have to come from. See components/domicile/browser/keyboard_layout.h.
using KeymapSink = base::RepeatingCallback<void(const std::string&)>;

// How a `warp_pointer` off this channel reaches the cursor it is about.
//
// A callback for KeymapSink's reason and one more. The reason: this channel is
// read on the IO thread and a cursor belongs to the UI thread, along with the
// window it is moved within -- so the binder, which runs on the UI thread,
// binds this to it. The one more: THE CURSOR IS NOT THE COMPOSITOR'S HERE.
// This message reaches no socket at all; the browser process draws the pointer
// and the browser process moves it, which is why what the page asked for stops
// in a callback rather than in a line of JSON. A page's own coordinates, in
// CSS pixels, so this target stays free of //ui and of the window the point is
// clamped into. See components/domicile/browser/pointer_warp.h.
// `only_over` and `unless_over` are the boxes the pointer moves from and stays
// put over; see `PointerWarps`.
using PointerWarpSink =
    base::RepeatingCallback<void(double x,
                                 double y,
                                 const std::vector<gfx::RectF>& only_over,
                                 const std::optional<gfx::RectF>& unless_over)>;

// How a `confine_pointer` reaches the cursor it is about, for
// PointerWarpSink's reasons: boxes in the page's CSS pixels, none to let go.
// `confined` is answered on this channel's sequence with whether the platform
// can hold the pointer.
using PointerConfineSink = base::RepeatingCallback<void(
    const std::vector<gfx::RectF>& boxes,
    base::OnceCallback<void(bool confined)> confined)>;

// How the desktop's theme reaches the color scheme every page in this process
// is drawn in. A callback for KeymapSink's reason: NativeTheme belongs to the
// UI thread. See components/domicile/browser/color_scheme.h.
using ThemeSink = base::RepeatingCallback<void(mojom::Theme)>;

// How the extensions the desk's config names reach the profile they are
// installed into. A callback for KeymapSink's reason: a Profile and its
// ExtensionService belong to the UI thread, and both are //chrome. See
// components/domicile/browser/extension_installer.h.
using ExtensionsSink = base::RepeatingCallback<void(const ExtensionList&)>;

// How the desk's pointer theme reaches the cursor factory that draws from it,
// or nullopt for Chromium's own art. A callback for KeymapSink's reason: the
// cursor belongs to the UI thread. See
// ui/base/cursor/domicile/desk_cursor_theme.h.
using CursorThemeSink =
    base::RepeatingCallback<void(std::optional<ui::DeskCursorTheme>)>;

// How the sites the desk's config draws dark reach the process that draws
// them. A callback for KeymapSink's reason: WebPreferences are computed on the
// UI thread. See components/domicile/browser/force_dark.h.
using ForceDarkSink =
    base::RepeatingCallback<void(std::vector<std::string>)>;

// How the desk's browser profiles reach the profile the shell is in, with the
// shell frame whose channel heard them. Process-wide rather than a constructor
// argument, as WebViewGuest::SetInspect: //chrome sets it once with
// SetBrowserProfilesSink, before any channel; a test sets one and gives it back
// with a null sink. A callback for KeymapSink's
// reason: a Profile belongs to the UI thread. See
// chrome/browser/domicile/domicile_browser_profiles.h.
using BrowserProfilesSink =
    base::RepeatingCallback<void(const Page&, const BrowserProfiles&)>;
void SetBrowserProfilesSink(BrowserProfilesSink sink);

// How the desk's lock reaches the shell page's focus owner, with the shell
// frame whose channel heard it, before the page hears it. Process-wide as
// BrowserProfilesSink: //chrome sets it once with SetDeskLockedSink, before
// any channel; a test sets one and gives it back with a null sink. See
// chrome/browser/domicile/domicile_desk_focus.h.
using DeskLockedSink = base::RepeatingCallback<void(const Page&, bool)>;
void SetDeskLockedSink(DeskLockedSink sink);

// What a shell page's channel tells the desk's focus owner, which holds which
// window has the keys. See chrome/browser/domicile/domicile_desk_focus.h.
struct DeskFocusLine {
  enum class Kind {
    // The shell asks to give `window` the keys (`focusApp`), or to take them
    // (empty), having handled every input up to `serial`.
    kRequested,
    // The compositor moved its keyboard to `window`, or to the shell (empty).
    kCompositorFocused,
    // `window` holds a shortcuts inhibitor, or let it go (`inhibits`).
    kInhibits,
    // `window` left the desk.
    kClosed,
    // A new compositor took over from one that hung up.
    kCompositorReplaced,
    // The page bound a new channel, which knows nothing the owner told the
    // one before.
    kChannelBound,
    // The page hears event `serial`, which it may answer by asking for the
    // keys: a window opened or closed.
    kShellEvent,
    // The page handled event `serial`, a chord's or one of kShellEvent's.
    kEventHandled,
    // The page said input mark `serial` (InputMark): it handled every input
    // the browser sent before it asked for the mark.
    kInputMarked,
  };
  Kind kind = Kind::kRequested;
  std::string window;
  bool inhibits = false;
  uint64_t serial = 0;

  friend bool operator==(const DeskFocusLine&, const DeskFocusLine&) = default;
};

// How those words reach the owner, with the shell frame whose channel heard
// them. Process-wide as DeskLockedSink, and set the same way.
using DeskFocusSink =
    base::RepeatingCallback<void(const Page&, const DeskFocusLine&)>;
void SetDeskFocusSink(DeskFocusSink sink);

// How the desk's spell checking reaches the browser's profiles. Process-wide
// as BrowserProfilesSink: //chrome sets it once with SetSpellcheckSink, before
// any channel; a test sets one and gives it back with a null sink. See
// chrome/browser/domicile/domicile_spellcheck.h.
using SpellcheckSink =
    base::RepeatingCallback<void(const SpellcheckSettings&)>;
void SetSpellcheckSink(SpellcheckSink sink);

// How an agent seat's input for the browser's pages (`agent_input`) reaches
// //chrome, which finds the page and hands it the event. `tell` sends a
// message back on the channel that heard it, from any thread: what the event
// reached, and the user's own input reaching a window the seat holds. Every
// page's channel hears each event, so the sink keeps the first of each serial.
// Process-wide as SpellcheckSink: //chrome sets it once with
// SetAgentInputSink, before any channel. A callback for KeymapSink's reason:
// pages belong to the UI thread. See
// chrome/browser/domicile/domicile_agent_input.h.
using AgentInputTell = base::RepeatingCallback<void(base::DictValue)>;
using AgentInputSink =
    base::RepeatingCallback<void(AgentPageInput, AgentInputTell)>;
void SetAgentInputSink(AgentInputSink sink);

// How the windows each agent seat holds (`seats`' `holds`, by seat id) reach
// //chrome, so the user's own press or key in a browser window an agent only
// used, by ref or before, takes it back as in a native window. `tell` is
// AgentInputSink's, null when the compositor hung up: then no seat is left.
// Process-wide as AgentInputSink: //chrome sets it once with
// SetAgentHoldsSink, before any channel; a test sets one and gives it back
// with a null sink. See chrome/browser/domicile/domicile_agent_input.h.
using AgentHolds = std::map<std::string, std::vector<std::string>>;
using AgentHoldsSink =
    base::RepeatingCallback<void(AgentHolds, AgentInputTell)>;
void SetAgentHoldsSink(AgentHoldsSink sink);

// The shell's control channel, in the browser process.
//
// Speaks newline-delimited JSON over the compositor's unix control socket --
// the same protocol the deleted WebSocket bridge carried, byte for byte, so
// the compositor did not have to change. What changed is who may speak it: a
// mojo interface bound for the shell's origin, rather than a TCP port every
// process on the machine could reach.
class ControlChannel : public mojom::ControlChannel {
 public:
  // `socket_path` is the compositor's --chrome-socket. `client` is how
  // messages coming the other way reach the page.
  // Owns its own receiver and deletes itself when the page goes away, or when
  // no compositor answers for kReachFor -- at the start or after one hangs up.
  // The page's end is closed then, which is the only way a shell can tell:
  // resetting just the client remote silences the inbound direction and leaves
  // the page holding a channel that looks alive and swallows everything
  // written to it.
  // `page` is the frame the channel was bound for, which is what a chord
  // pressed in one of its `<webview>`s is delivered by -- see ShortcutRegistry.
  ControlChannel(const std::string& socket_path,
                 mojo::PendingReceiver<mojom::ControlChannel> receiver,
                 KeymapSink keymap_sink,
                 PointerWarpSink warp_sink,
                 PointerConfineSink confine_sink,
                 ThemeSink theme_sink,
                 ExtensionsSink extensions_sink,
                 CursorThemeSink cursor_theme_sink,
                 ForceDarkSink force_dark_sink,
                 const Page& page);

  ControlChannel(const ControlChannel&) = delete;
  ControlChannel& operator=(const ControlChannel&) = delete;

  ~ControlChannel() override;

  // mojom::ControlChannel:
  void SetClient(
      mojo::PendingRemote<mojom::ControlChannelClient> client) override;
  void Spawn(const std::vector<std::string>& command,
             const std::string& from) override;
  void SearchFiles(const std::string& query) override;
  void CallSystem(uint32_t id, const std::string& request) override;
  void AnswerPortalRequest(uint32_t id, const std::string& answer) override;
  void ChangeConfig(const std::string& request) override;
  void CopyClipboardEntry(uint32_t entry) override;
  void RemoveClipboardEntry(uint32_t entry) override;
  void ActivateTrayItem(const std::string& id,
                        mojom::TrayAction action) override;
  void DismissNotifications(const std::vector<uint32_t>& ids) override;
  void InvokeNotificationAction(uint32_t id,
                                const std::string& action) override;
  void ReplyToNotification(uint32_t id, const std::string& text) override;
  void FocusApp(const std::string& app_id, uint64_t serial) override;
  void FocusChrome(uint64_t serial) override;
  void EventHandled(uint64_t serial) override;
  void SyncFrames() override;
  void WarpPointer(double x,
                   double y,
                   const std::vector<gfx::RectF>& only_over,
                   const std::optional<gfx::RectF>& unless_over) override;
  void ConfinePointer(const std::vector<gfx::RectF>& boxes,
                      ConfinePointerCallback confined) override;
  void PointerPosition(PointerPositionCallback answer) override;
  void WatchPointer(bool watching) override;
  void CloseApp(const std::string& app_id) override;
  void TakeOver(const std::string& app_id) override;
  void GiveBack(const std::string& app_id) override;
  void AnswerAgent(const std::string& seat,
                   const std::string& app_id,
                   bool hand_over) override;
  void SetAppBounds(const std::string& app_id,
                    double x,
                    double y,
                    double width,
                    double height) override;
  void SetDesktopSize(double width, double height) override;
  void SetDevicePixelRatio(double ratio) override;
  void SetTheme(mojom::Theme theme) override;
  void Unlock(const std::string& passphrase) override;
  void Lock() override;
  void ThemeCaptured(mojom::Theme theme) override;
  void ShellRan(const std::string& serial) override;
  void ShellFailed(const std::string& serial, const std::string& why) override;
  void GrabShortcut(mojom::ShortcutPtr shortcut, bool while_inhibited) override;
  void UngrabShortcut(mojom::ShortcutPtr shortcut) override;
  void GrabGesture(mojom::GestureGrabPtr grab) override;
  void UngrabGesture(mojom::GestureGrabPtr grab) override;
  void GrabModifierTap(mojom::TapModifier modifier,
                       bool while_inhibited,
                       base::TimeDelta longest) override;
  void UngrabModifierTap(mojom::TapModifier modifier) override;

  // The channel of shell frame `page`, or null. On this channel's sequence
  // only.
  static ControlChannel* ForPage(const Page& page);
  // From the desk's focus owner, on any thread: runs `send` with the channel
  // of shell frame `page`, after every send queued before it, and once the
  // page said `mark` (InputMark), or at once for 0. A key for a window so
  // reaches it after the pointer input the page forwarded to windows before
  // the key, and before what the page forwards of the input after it.
  //
  // Queued, not posted: the channels' sequence runs a message from the page
  // as soon as its pipe signals, ahead of tasks posted to it earlier. So the
  // channel takes the queue before each message from the page, and a release
  // the page forwards cannot pass a key queued before the browser sent the
  // release to the page. Post TakeOwnerSends after queuing, for the sends
  // that no message from the page comes after.
  static void QueueFromOwner(const Page& page,
                             uint64_t mark,
                             base::OnceCallback<void(ControlChannel*)> send);
  // On the channels' sequence: the newest channel of `page` takes what the
  // owner queued for it. With no channel, the sends are dropped.
  static void TakeOwnerSends(const Page& page);
  // From the desk's focus owner, which decided it: gives `app_id` the
  // keyboard, or the shell (empty), and does not tell the owner back.
  void SendFocus(const std::string& app_id);
  // From the owner: a key for `app_id`'s window, with the modifiers held
  // where the compositor may not know them, if it says.
  void SendKey(const std::string& app_id,
               uint32_t keycode,
               bool pressed,
               mojom::KeyModifiersPtr modifiers = nullptr);
  // From the owner: tells the page that `app_id`'s window got a key press
  // that types.
  void TellKeyDelivered(const std::string& app_id);
  // From the owner: tells the page that it refused its ask for `app_id`'s
  // window, or for the shell (empty).
  void TellFocusRefused(const std::string& app_id);
  // Whether the window the desk's focus owner gave the keys holds a shortcuts
  // inhibitor. Its grabbed gestures and modifier taps then go to the window,
  // as its grabbed chords go to it as keys. See DeskGestures::SetInhibited
  // and DeskModifierTaps::SetInhibited.
  void SetKeyboardWindowInhibits(bool inhibits);
  void PointerMotion(const std::string& app_id,
                     double x,
                     double y,
                     bool moved) override;
  void PointerRelative(const std::string& app_id,
                       double dx,
                       double dy,
                       double dx_unaccel,
                       double dy_unaccel) override;
  void PointerConstrained(const std::string& app_id, bool active) override;
  void PointerLeave(const std::string& app_id) override;
  void PointerButton(const std::string& app_id,
                     uint32_t button,
                     bool pressed) override;
  void PointerPinch(const std::string& app_id, mojom::PinchPtr pinch) override;
  void Touch(const std::string& app_id, mojom::TouchPtr touch) override;
  void Drag(const std::string& app_id,
            mojom::DragPhase phase,
            double x,
            double y) override;
  void PointerAxis(const std::string& app_id,
                   double dx,
                   double dy,
                   int32_t v120_x,
                   int32_t v120_y,
                   mojom::PointerAxisSource source,
                   bool stop_x,
                   bool stop_y) override;
  void InputMark(uint64_t mark) override;

 private:
  class OwnerSendsFirst;

  // Takes what the owner queued for this page and runs what may go, unless a
  // newer channel of the page takes it.
  void TakeQueuedSends();
  // Runs the owner's sends whose mark the page said, in order.
  void RunOwnerSends();
  // The page did not say the mark the oldest send waits for in time.
  void OwnerMarkOverdue();

  // Tells the desk's focus owner `line`, if the browser set a sink.
  void TellDeskFocus(const DeskFocusLine& line);
  // Numbers an event the page hears and tells the owner of it. Returns its
  // serial.
  uint64_t ShellEvent();
  void AskForKeys(const std::string& window, uint64_t serial);

  // THE SOCKET IS EXPECTED TO BE MISSING AT FIRST, AND THAT IS THE LAUNCH
  // ORDER RATHER THAN A FAULT. The browser has to be running before the
  // compositor can connect to it as a producer, so the shell is loaded -- and
  // this channel opened -- while the compositor is still starting. Giving up on
  // the first ENOENT would hand every shell a dead channel on every launch.
  //
  // Bounded, because a page that will never have a compositor should find out
  // rather than sit there. These are the deleted bridge's numbers, kept so the
  // behavior a shell sees does not change with the transport under it.
  static constexpr base::TimeDelta kReachFor = base::Seconds(30);
  static constexpr base::TimeDelta kRetryEvery = base::Milliseconds(50);

  // The version this speaks in `hello`. Must match the SDK's PROTOCOL_VERSION;
  // a mismatch is what `welcome` exists to catch.
  static constexpr int kProtocolVersion = 1;

  void Connect();
  void OnConnect(int result);
  void OnConnectFailed();
  // The compositor hung up. Ends for the page what that compositor had --
  // every call with `compositor_gone`, every window with `app_closed` -- and
  // dials the next one, for kReachFor like the first. See "A compositor
  // restart" in docs/architecture/ENGINE-FORK.md.
  void OnHungUp();

  // Serialize a dict and queue it. Every outbound member funnels through here,
  // so the framing and the queueing exist once rather than seventeen times.
  void SendMessage(base::DictValue message);
  void Send(const std::string& json_line);
  void FlushQueue();
  // Writes until the socket is full or nothing is queued.
  void Write();
  void OnWrite(int result);
  // Takes in one write's result. Returns whether there is more to write.
  bool Wrote(int result);
  // Puts the line being written back at the front of the queue.
  void RequeueTheLineInFlight();
  // Answers each of the page's config changes no compositor will answer, in
  // order, with a refusal, so each the page sent has exactly one answer.
  void RefuseTheUnansweredConfigChanges();

  // The registry's three deliveries, on this channel's own sequence. All are
  // registered wrapped in base::BindPostTask, because a press is matched on the
  // UI thread and `client_` is a mojo remote bound to the IO thread. A press,
  // a gesture and a tap carry the desk's serial where they were matched.
  void DeliverShortcut(Chord chord, uint64_t serial);
  void DeliverRelease(Chord chord);
  void DeliverModifiers(Modifiers modifiers);
  // A phase of a touchpad gesture this page took; see DeskGestures. Posted
  // here for DeliverShortcut's reason: gestures arrive on the input thread.
  void DeliverGesture(const ui::NativeGesture& gesture, uint64_t serial);
  // A phase of a swipe or hold the shell did not grab, for the compositor to
  // give the native window under the pointer. Dropped while no compositor is
  // connected: its gesture would begin on a window it never heard of.
  void ForwardGesture(const ui::NativeGesture& gesture);
  // A tap of a modifier alone this page grabbed; see DeskModifierTaps.
  // Posted here for DeliverShortcut's reason.
  void DeliverModifierTap(TapModifier modifier,
                          base::TimeDelta held,
                          uint64_t serial);
  // Somebody used the desk; see DeskActivity. Dropped while no compositor is
  // connected: the next one starts its idle clock fresh.
  void SomebodyIsHere(const std::string& input, ActivityKind kind);
  // The engine caught itself in a bug; see DeskFaults. Held while no
  // compositor is connected, so the person still hears of it.
  void FaultFound(const std::string& what);
  // The pointer moved on the desk; see DeskPointer. Dropped while no
  // compositor is connected, like SomebodyIsHere.
  void DeskPointerMoved(const DeskPointerAt& at);
  // The pointer on screen changed; see ui::DeskCursorImageSource. Dropped
  // while no compositor is connected: the next one is sent the pointer as it
  // is then, after `hello`.
  void DeskCursorChanged(const ui::DeskCursorImage& image);
  // The focused field changed, or a key goes to the input method first; see
  // ui::DeskInputMethod. Sent by the one channel it picked. Dropped while no
  // compositor is connected: with none there is no input method either.
  void SendTextField(const ui::DeskTextField& field);
  void SendKeyForInputMethod(uint32_t evdev_code, bool pressed);
  // A key a screen reader hears; see ui::ScreenReaderKeys, which picked this
  // channel. Dropped while no compositor is connected: the next one's reader
  // never asked for it.
  void SendScreenReaderKey(const ui::ScreenReaderKey& key);

  void ReadLoop();
  void OnRead(int result);
  // Takes in one read's result. Returns whether to read on.
  bool TakeIn(int result);
  // One complete line off the socket. Anything unparseable is dropped with a
  // log rather than closing the channel: a message this build does not know
  // about is a compositor newer than it, not a broken stream.
  // `from_compositor` is false for a line this channel made or held, which
  // Track and the open calls have already seen or must not.
  void DispatchLine(const std::string& line, bool from_compositor);
  // What `line` says of a window, kept for OnHungUp.
  void Track(const wire::HostLine& line);
  // One line the generated reader read (`common/host_lines.h`), handed on.
  // Specialized for each in the .cc.
  template <typename Line>
  void Handle(Line line);

  const std::string socket_path_;
  const KeymapSink keymap_sink_;
  const PointerWarpSink warp_sink_;
  const PointerConfineSink confine_sink_;
  const ThemeSink theme_sink_;
  const ExtensionsSink extensions_sink_;
  const CursorThemeSink cursor_theme_sink_;
  const ForceDarkSink force_dark_sink_;
  // The frame the channel was bound for, which BrowserProfilesSink is told.
  const Page page_;
  mojo::Receiver<mojom::ControlChannel> receiver_;
  mojo::Remote<mojom::ControlChannelClient> client_;

  // This page's registration with the process's shortcut registry, given back
  // in the destructor. The claims it made are not: the desktop's keys stay the
  // desktop's across a reload, and a gap between the two is a chord delivered
  // to whatever window is focused instead.
  ShortcutRegistry::ChannelId channel_;
  // This channel's registration with the process's DeskActivity, given back in
  // the destructor.
  DeskActivity::ListenerId activity_;
  // And with the process's DeskFaults.
  DeskFaults::ListenerId faults_;
  // And with the process's DeskPointer.
  DeskPointer::ListenerId pointer_;
  // Whether the page hears the pointer's moves, and the place it heard last.
  // See WatchPointer.
  bool pointer_watched_ = false;
  std::optional<gfx::PointF> told_pointer_;
  // And with the process's DeskGestures, which forgets this page's grabs with
  // it: a reloaded shell grabs its gestures again.
  DeskGestures::ChannelId gestures_;
  // And with the process's DeskModifierTaps, likewise.
  DeskModifierTaps::ChannelId taps_;
  // And with the process's ui::DeskCursorImageSource.
  ui::DeskCursorImageSource::ListenerId cursor_;
  // And with the process's ui::DeskInputMethod.
  ui::DeskInputMethod::ChannelId input_method_;
  // And with the process's ui::ScreenReaderKeys.
  ui::ScreenReaderKeys::ChannelId screen_reader_;

  std::unique_ptr<net::UnixDomainClientSocket> socket_;
  bool connected_ = false;
  // Whether a compositor has ever answered, so the next one is a replacement.
  bool ever_connected_ = false;

  // What OnHungUp ends: the compositor's windows the page has heard of, and
  // the page's system calls.
  std::set<std::string> open_apps_;
  OpenCalls calls_;
  // The page's config changes sent or queued and not yet answered. Answers
  // carry no id, so the page matches them to its changes by order; every
  // change must get one, from the compositor or from
  // RefuseTheUnansweredConfigChanges.
  int config_changes_unanswered_ = 0;

  base::TimeTicks give_up_at_;
  base::OneShotTimer retry_timer_;

  // A page that hangs would hold every key for a window. Longer than a
  // working page takes: it says a mark as soon as its main thread is free.
  static constexpr base::TimeDelta kMarkTime = base::Seconds(1);
  // The owner's sends that wait for a mark, and those behind them, oldest
  // first.
  std::deque<std::pair<uint64_t, base::OnceCallback<void(ControlChannel*)>>>
      owner_sends_;
  // The newest mark the page said.
  uint64_t marked_ = 0;
  base::OneShotTimer mark_overdue_;

  // What the page said while no compositor was connected, in order: before the
  // first, or between one hanging up and the next. The deleted bridge queued
  // these too, and dropping them instead would lose exactly the messages a
  // shell sends at startup.
  std::vector<std::string> pending_;
  // Whether `write_buffer_` holds a line not wholly written.
  bool writing_ = false;
  std::string write_buffer_;
  size_t write_offset_ = 0;

  // The page's lines that arrived before its SetClient, in order. Filled only
  // until then, since `client_` stays bound after it.
  std::vector<std::string> held_;

  scoped_refptr<net::IOBuffer> read_buffer_;
  // One per compositor: a line the last one left half-written is not the
  // next one's.
  std::unique_ptr<LineFramer> framer_ = std::make_unique<LineFramer>();

  base::WeakPtrFactory<ControlChannel> weak_factory_{this};
};

// Bind a control channel for a frame, reading the compositor's socket path off
// the command line. Self-owned: it lives as long as the pipe does.
//
// THIS IS NOT THE ACCESS CONTROL. The caller decides who may reach it, and
// that decision -- registering the interface only for a document whose origin
// is domicile:// -- is the whole of the security property. See
// PopulateChromeFrameBinders.
void BindControlChannel(mojo::PendingReceiver<mojom::ControlChannel> receiver,
                        KeymapSink keymap_sink,
                        PointerWarpSink warp_sink,
                        PointerConfineSink confine_sink,
                        ThemeSink theme_sink,
                        ExtensionsSink extensions_sink,
                        CursorThemeSink cursor_theme_sink,
                        ForceDarkSink force_dark_sink,
                        const Page& page);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_CONTROL_CHANNEL_H_
