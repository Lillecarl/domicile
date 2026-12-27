// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT
//
// Generated from `platform/core/protocol/wire/protocol.schema.json` by
// `platform/sdk/core/codegen/generate-wire.ts`. Do not edit. Change
// `platform/core/protocol`, write its schema afresh (see `tests/schema.rs`
// there) and run `bun run generate` in `platform/sdk/core`.
//
// The compositor's lines the control channel reads, as structs, and their
// reader. A key it does not know is ignored, as is an enum's name in a field
// with a default, so a newer compositor can add either.

#ifndef COMPONENTS_DOMICILE_COMMON_HOST_LINES_H_
#define COMPONENTS_DOMICILE_COMMON_HOST_LINES_H_

#include <array>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/types/expected.h"
#include "base/values.h"

namespace domicile::wire {

// The compositor's compiled keymap, in `XKB_KEYMAP_FORMAT_TEXT_V1`.
//
// Read by the browser process and never forwarded to the page. Off
// ChromeOS, Chromium's DRM/Ozone build never sets a keymap, so typing
// into the shell produces no characters. Sending the compiled text, not
// the XKB config, keeps one source for the layout. Sent with the
// handshake so a reloaded page gets it again.
struct HostLineKeymap {
  std::string keymap;

  friend bool operator==(const HostLineKeymap&,
                         const HostLineKeymap&) = default;
};

// [`SiteAccess`] other than a list of sites.
enum class SiteAccessMode {
  kOnClick,
  kAllSites,
};

// Which sites an extension runs on: a mode, or only the hosts listed (each
// also as `*.host` for its subdomains).
using SiteAccess = std::variant<SiteAccessMode, std::vector<std::string>>;

// One extension's chrome://extensions settings, in
// [`HostMessage::Extensions`]. Each is left as the user set it when absent,
// as is a command `commands` leaves out.
struct ExtensionSettings {
  // Keys for its commands, by command name, as Chrome spells them, such as
  // `"Ctrl+Shift+K"`; `""` for none.
  std::optional<base::flat_map<std::string, std::string>> commands;
  // Runs on `file://` pages.
  std::optional<bool> file_access;
  // Which sites it runs on.
  std::optional<SiteAccess> site_access;
  // May use `chrome.userScripts`.
  std::optional<bool> user_scripts;

  friend bool operator==(const ExtensionSettings&,
                         const ExtensionSettings&) = default;
};

// The Chrome extensions to install into the browser windows' profile. See
// `docs/architecture/EXTENSIONS.md`.
//
// `web_store` holds Chrome Web Store ids; `unpacked` holds absolute paths
// to unpacked extension directories; `settings` holds each extension's
// chrome://extensions settings by id. Always the full list: the browser
// removes what it installed and the list no longer names, and puts back
// Chrome's default for a setting it no longer names. Sent with the
// handshake and on reloads that change it. Not sent when nothing is
// configured, because an empty list uninstalls everything.
struct HostLineExtensions {
  base::flat_map<std::string, ExtensionSettings> settings;
  std::vector<std::string> unpacked;
  std::vector<std::string> web_store;

  friend bool operator==(const HostLineExtensions&,
                         const HostLineExtensions&) = default;
};

// How a profile's pages block ads and trackers, in
// [`BrowserProtections`].
enum class AdBlocking {
  kStandard,
  kStrict,
  kOff,
};

// What a [`BrowserProfile`] keeps sites from learning: the config's
// `browser.profiles.<id>.protections`.
struct BrowserProtections {
  // How its pages block ads and trackers.
  AdBlocking block_ads_and_trackers;
  // Blocks windows opened without a click, the lists' `$popup` and
  // `$popunder` rules, and tab-unders.
  bool block_popups = false;
  // Blocks cookies a page's embedded sites set or read.
  bool block_third_party_cookies = false;
  // Sends `Sec-GPC: 1` and sets `navigator.globalPrivacyControl`.
  bool global_privacy_control = false;
  // Hides cookie banners with the `cookie_banner_lists`.
  bool hide_cookie_banners = false;
  // Farbles what pages read of the device.
  bool hide_device_details = false;
  // Keeps WebRTC from telling sites the local network address.
  bool hide_local_ip_address = false;
  // Takes the click ids out of links to other sites.
  bool remove_tracking_from_links = false;

  friend bool operator==(const BrowserProtections&,
                         const BrowserProtections&) = default;
};

// One browser profile, in [`HostMessage::BrowserProfiles`].
struct BrowserProfile {
  // `#rrggbb`.
  std::string color;
  // The extension ids it turns on; `None` turns on all of them, or none
  // for a private profile.
  std::optional<std::vector<std::string>> extensions;
  // Names its directory: lowercase letters, digits and `-`.
  std::string id;
  std::string name;
  // Keeps nothing past its last page.
  bool private_ = false;
  BrowserProtections protections;

  friend bool operator==(const BrowserProfile&,
                         const BrowserProfile&) = default;
};

// The browser profiles and the profile each site opens in: the config's
// `browser`. See `docs/architecture/BROWSER-PROFILES.md`.
//
// Always the full set. Sent with the handshake and on reloads that
// change it. Not sent by a host without a config, whose browser keeps
// one profile and its private one.
struct HostLineBrowserProfiles {
  // Whether Electron apps' web pages are blocked in too, in Standard.
  bool block_in_electron_apps = false;
  // The filter lists ads and trackers are blocked with: `https:`
  // addresses and absolute paths.
  std::vector<std::string> block_lists;
  // Filter rules of the user's own, on top of `block_lists`.
  std::vector<std::string> block_rules;
  // The filter lists cookie banners are hidden with, as
  // `block_lists`.
  std::vector<std::string> cookie_banner_lists;
  std::string default_private_profile;
  std::string default_profile;
  std::vector<BrowserProfile> profiles;
  // The scriptlets the lists' `##+js(...)` rules run, as
  // adblock-rust's resources file: an `https:` address, which may
  // end in `#sha256=` and the file's hash, or an absolute path.
  // `None` runs none.
  std::optional<std::string> scriptlet_resources;
  // Profile ids by site: a host, `*.host`, or a host and path.
  base::flat_map<std::string, std::string> sites;

  friend bool operator==(const HostLineBrowserProfiles&,
                         const HostLineBrowserProfiles&) = default;
};

// Host names of sites the browser draws dark while the theme is dark.
//
// The config's `theme.force_dark`. Always the full list. Sent with the
// handshake and on reloads that change it.
struct HostLineForceDark {
  std::vector<std::string> sites;

  friend bool operator==(const HostLineForceDark&,
                         const HostLineForceDark&) = default;
};

// The config's `spellcheck`: whether the browser checks spelling in
// pages' text fields, and in which languages. Sent with the handshake and
// on reloads that change it.
struct HostLineSpellcheck {
  bool enabled = false;
  std::vector<std::string> languages;

  friend bool operator==(const HostLineSpellcheck&,
                         const HostLineSpellcheck&) = default;
};

// Whether the browser's keys go to the input method first
// ([`ChromeMessage::KeyForInputMethod`]): an input method holds the
// keyboard, a browser field is the editor, and the desk is unlocked.
// Read by the browser process and never forwarded to the page. Sent on
// every change. See `docs/architecture/TEXT-INPUT.md`.
struct HostLineInputMethod {
  bool composing = false;

  friend bool operator==(const HostLineInputMethod&,
                         const HostLineInputMethod&) = default;
};

// The keys a screen reader hears and takes: every one it hears is sent
// back as [`ChromeMessage::ScreenReaderKey`], and one it takes reaches no
// window and no shortcut. Read by the browser process and never forwarded
// to the page. Sent on every change, and empty while there is no reader,
// the config's `accessibility.screen_reader_keys` is off, or the desk is
// locked.
struct HostLineScreenReaderGrabs {
  // Takes every key.
  bool grabbed = false;
  // An XKB keysym, and the exact XKB modifier mask it is taken with.
  std::vector<std::array<uint32_t, 2>> keystrokes;
  // XKB keysyms. Each is taken, and so is every key pressed while one
  // is held.
  std::vector<uint32_t> modifiers;
  // Hears every key.
  bool watched = false;

  friend bool operator==(const HostLineScreenReaderGrabs&,
                         const HostLineScreenReaderGrabs&) = default;
};

// The pointer moved to `x`, `y` on the desk, in the shell page's CSS
// pixels. While a button is down the page it was pressed in keeps the
// pointer, and a drag that page started goes over the pages under it.
struct AgentPageInputPointer {
  double x = 0;
  double y = 0;

  friend bool operator==(const AgentPageInputPointer&,
                         const AgentPageInputPointer&) = default;
};

// An evdev button code.
struct AgentPageInputButton {
  uint32_t button = 0;
  bool pressed = false;

  friend bool operator==(const AgentPageInputButton&,
                         const AgentPageInputButton&) = default;
};

// Scrolled by `dx`, `dy` logical pixels, down and right positive.
struct AgentPageInputScroll {
  double dx = 0;
  double dy = 0;

  friend bool operator==(const AgentPageInputScroll&,
                         const AgentPageInputScroll&) = default;
};

// An evdev key code, into the window the seat's keyboard is in.
struct AgentPageInputKey {
  uint32_t keycode = 0;
  bool pressed = false;

  friend bool operator==(const AgentPageInputKey&,
                         const AgentPageInputKey&) = default;
};

// The seat's keyboard goes to browser window `window`.
struct AgentPageInputFocus {
  std::string window;

  friend bool operator==(const AgentPageInputFocus&,
                         const AgentPageInputFocus&) = default;
};

// The seat's pointer left the browser's pages, for a native window.
struct AgentPageInputLeave {

  friend bool operator==(const AgentPageInputLeave&,
                         const AgentPageInputLeave&) = default;
};

// The seat's keyboard left the browser's pages.
struct AgentPageInputBlur {

  friend bool operator==(const AgentPageInputBlur&,
                         const AgentPageInputBlur&) = default;
};

// Every button and key the seat holds in the pages comes up.
struct AgentPageInputLetGo {

  friend bool operator==(const AgentPageInputLetGo&,
                         const AgentPageInputLetGo&) = default;
};

// The seat is gone: it lets go, leaves and blurs.
struct AgentPageInputGone {

  friend bool operator==(const AgentPageInputGone&,
                         const AgentPageInputGone&) = default;
};

// One event of an agent seat's input, in [`HostMessage::AgentInput`].
// Which one its `kind` names.
using AgentPageInput = std::variant<
    AgentPageInputPointer,
    AgentPageInputButton,
    AgentPageInputScroll,
    AgentPageInputKey,
    AgentPageInputFocus,
    AgentPageInputLeave,
    AgentPageInputBlur,
    AgentPageInputLetGo,
    AgentPageInputGone>;

// One event of an agent seat's input for the browser's pages: the
// agent's pointer is over the shell's page rather than a native window,
// or its keyboard is in a browser window.
//
// The browser finds the page at the point and hands it the event without
// moving the user's pointer or focus, and refuses a point where the
// shell itself is (agents act on the shell by ref), a window the user
// is in, and a window in `barred`. It answers each with
// [`ChromeMessage::AgentInputReached`] of the same `serial`, unless
// `quiet`. Every page's channel hears it; the browser keeps the first of
// each serial, which grows across compositor restarts.
struct HostLineAgentInput {
  // Browser windows the event must not reach: the user took them
  // from this agent, or another agent holds them. The browser refuses
  // the event there, as it does where the user is.
  std::optional<std::vector<std::string>> barred;
  AgentPageInput input;
  std::optional<bool> quiet;
  // `agent-<session>`, as in [`AgentSeat::id`].
  std::string seat;
  uint64_t serial = 0;

  friend bool operator==(const HostLineAgentInput&,
                         const HostLineAgentInput&) = default;
};

// Text being composed, in [`HostMessage::Composition`]: shown in place,
// with the cursor from `cursor_begin` to `cursor_end`, byte offsets into
// `text`. Both `-1` hides the cursor.
struct Preedit {
  int32_t cursor_begin = 0;
  int32_t cursor_end = 0;
  std::string text;

  friend bool operator==(const Preedit&, const Preedit&) = default;
};

// What the input method did to the browser's focused field, applied
// together: delete around the cursor, then commit, then show the preedit
// (`text-input-v3`'s `done`). Read by the browser process and never
// forwarded to the page.
//
// `serial` grows with each composition or passed key, across compositor
// restarts, so a browser hearing it on several connections applies it
// once.
struct HostLineComposition {
  std::optional<std::string> commit;
  // Bytes before and after the cursor, in the field's UTF-8 text.
  std::optional<std::array<uint32_t, 2>> delete_;
  std::optional<Preedit> preedit;
  uint64_t serial = 0;

  friend bool operator==(const HostLineComposition&,
                         const HostLineComposition&) = default;
};

// A key from [`ChromeMessage::KeyForInputMethod`] the input method passed
// on uncomposed, for the browser to type as it would have. `serial` as in
// [`HostMessage::Composition`].
struct HostLineKeyPassed {
  uint32_t keycode = 0;
  bool pressed = false;
  uint64_t serial = 0;

  friend bool operator==(const HostLineKeyPassed&,
                         const HostLineKeyPassed&) = default;
};

// Response to `Hello`; declares the version the host agreed to speak.
struct HostLineWelcome {
  uint32_t protocol_version = 0;

  friend bool operator==(const HostLineWelcome&,
                         const HostLineWelcome&) = default;
};

// A window's title, sent whenever it changes.
//
// Sent only after [`HostMessage::AppAppeared`], which carries the title
// set before the first frame. `title` is optional only to match
// `AppAppeared`; xdg-shell cannot unset a title, so this never sends
// `None`. The chrome treats `""` as no title.
struct HostLineAppTitled {
  std::string app_id;
  std::optional<std::string> title;

  friend bool operator==(const HostLineAppTitled&,
                         const HostLineAppTitled&) = default;
};

// A window's desktop id (`xdg_toplevel.set_app_id`), sent whenever it
// changes.
//
// Sent only after [`HostMessage::AppAppeared`], as
// [`HostMessage::AppTitled`] is. xdg-shell cannot unset an app id, so
// this always carries one.
struct HostLineAppDesktopId {
  std::string app_id;
  std::string desktop_id;

  friend bool operator==(const HostLineAppDesktopId&,
                         const HostLineAppDesktopId&) = default;
};

// Whether a window holds an active `zwp_keyboard_shortcuts_inhibitor_v1`.
//
// While it has the keyboard, the desktop's shortcuts are its keys: the
// engine lets grabbed chords through to it, and a shell's own listeners
// should too. Sent after [`HostMessage::AppAppeared`] when the window
// holds one, then on each change.
struct HostLineAppInhibitsShortcuts {
  std::string app_id;
  bool inhibits = false;

  friend bool operator==(const HostLineAppInhibitsShortcuts&,
                         const HostLineAppInhibitsShortcuts&) = default;
};

// What a sandbox engine said about a client when it created its
// `wp_security_context_v1`. Each is `None` when the engine did not say.
struct Sandbox {
  // The engine's id for the application.
  std::optional<std::string> app_id;
  // The sandbox engine, such as `org.flatpak`.
  std::optional<std::string> engine;
  // The engine's id for this instance of the application.
  std::optional<std::string> instance_id;

  friend bool operator==(const Sandbox&, const Sandbox&) = default;
};

// The process on the far end of a client's connection.
//
// The kernel records it at `connect(2)` (`SO_PEERCRED`), so the client cannot
// forge it, unlike its app id or title.
struct Owner {
  uint32_t gid = 0;
  int32_t pid = 0;
  // The inode of the process's pidfd, which no other process gets while
  // the system is up, so it tells a reused pid apart. `None` on kernels
  // without pidfs (before Linux 6.9).
  std::optional<uint64_t> pidfd_inode;
  // The sandbox the client connected from, through a
  // `wp_security_context_v1` listener; `None` for an unsandboxed client.
  std::optional<Sandbox> sandbox;
  uint32_t uid = 0;

  friend bool operator==(const Owner&, const Owner&) = default;
};

// A Wayland toplevel drew its first frame; the chrome decides where to
// mount its `<app id="…">` element.
//
// Sent at the first buffer commit, so it carries everything the client
// set before drawing. Later changes follow in their own messages.
struct HostLineAppAppeared {
  // The window was open before the chrome said `hello`: the chrome
  // hears of it again, as a page that started again does, and not of
  // a window that opened. A shell that focuses new windows leaves it
  // alone.
  std::optional<bool> already_open;
  std::string app_id;
  // The client asked to draw its own frame (client-side decorations).
  // The compositor still answers "server side"; a shell can leave its
  // own frame off such a window where that suits it.
  bool client_frame = false;
  // The client's `xdg_toplevel.set_app_id`, which names its desktop
  // entry. Absent when the client set none; a later one follows in
  // [`HostMessage::AppDesktopId`].
  std::optional<std::string> desktop_id;
  // The client marked the window a dialog: it has a parent
  // (`xdg_toplevel.set_parent`) or a fixed size, as sway reads them.
  // Shells float dialogs at `size`.
  bool dialog = false;
  // The window's synced frame, for a page that renders `<app frame>`.
  // Above 0 only for a window that appeared before this page did. See
  // `docs/architecture/WINDOW-COMPOSITING.md#synced-frames`.
  std::optional<uint32_t> frame;
  // The process that connected the window's client.
  Owner owner;
  // The size the client drew its first frame at, logical.
  std::array<double, 2> size = {};
  std::optional<std::string> title;
  // The window's identifier on `ext-foreign-toplevel-list-v1`, which a
  // capture tool such as `grim -T` takes to name it. Fixed for the
  // window's life.
  std::string toplevel_id;
  // The window this one is a dialog for, when the client set one
  // before drawing (`xdg_toplevel.set_parent`). Here and not in a
  // [`HostMessage::AppTransientFor`] after this message: a chrome hears
  // each message on its own, and would place the dialog before it
  // heard of the parent.
  std::optional<std::string> transient_for;

  friend bool operator==(const HostLineAppAppeared&,
                         const HostLineAppAppeared&) = default;
};

// Each browser window's identifier on `ext-foreign-toplevel-list-v1`, by
// the engine's window id, as [`HostMessage::AppAppeared`] carries a
// native window's.
//
// Sent whenever the browser windows change, and after `welcome`. Latest
// wins.
struct HostLineBrowserToplevelIds {
  base::flat_map<std::string, std::string> toplevel_ids;

  friend bool operator==(const HostLineBrowserToplevelIds&,
                         const HostLineBrowserToplevelIds&) = default;
};

// A window's minimum size in logical units (`xdg_toplevel.set_min_size`).
//
// `0` on an axis means no limit. The compositor crops windows sized below
// this, so shells should respect it. Sent right after
// [`HostMessage::AppAppeared`], then only when it changes.
struct HostLineAppMinSize {
  std::string app_id;
  std::array<double, 2> size = {};

  friend bool operator==(const HostLineAppMinSize&,
                         const HostLineAppMinSize&) = default;
};

// A window's maximum size (`xdg_toplevel.set_max_size`), read as
// [`HostMessage::AppMinSize`] is.
struct HostLineAppMaxSize {
  std::string app_id;
  std::array<double, 2> size = {};

  friend bool operator==(const HostLineAppMaxSize&,
                         const HostLineAppMaxSize&) = default;
};

// A surface's synced frame: the page shows `app_id` at `frame` once its
// `<app frame>` says so.
struct AppFrame {
  std::string app_id;
  uint32_t frame = 0;

  friend bool operator==(const AppFrame&, const AppFrame&) = default;
};

// A client opened or moved a popup, such as a menu, a tooltip, a
// bubble drawn as a subsurface (Chromium's extension popups) or an input
// method's candidate list (over the window being typed in).
//
// The popup is its own `<app>`, positioned rather than laid out:
// `position` is its top-left relative to `parent`, and `size` its box,
// both logical. `parent` is a window or popup announced earlier. Closed
// with [`HostMessage::AppClosed`]. Shells must not treat a popup as a
// window: it has no title, focus or tiling. `grab` marks a menu that
// should close when a press lands elsewhere.
//
// `frames` names the synced frame of each surface the move goes with: a
// page that renders `<app frame>` sets them in the same update as the
// move. See `docs/architecture/WINDOW-COMPOSITING.md#synced-frames`.
struct HostLinePopupPlaced {
  std::string app_id;
  std::optional<std::vector<AppFrame>> frames;
  bool grab = false;
  std::string parent;
  std::array<double, 2> position = {};
  std::array<double, 2> size = {};

  friend bool operator==(const HostLinePopupPlaced&,
                         const HostLinePopupPlaced&) = default;
};

// A client's content size changed, in logical units (CSS pixels, as
// `wl_pointer` uses), not buffer pixels.
struct HostLineAppResized {
  std::string app_id;
  std::array<double, 2> size = {};

  friend bool operator==(const HostLineAppResized&,
                         const HostLineAppResized&) = default;
};

// The window a toplevel is a dialog for (`xdg_toplevel.set_parent`), or
// `None` for none, sent whenever it changes.
//
// One set before the first frame comes in [`HostMessage::AppAppeared`]
// instead. When the parent closes, its children take its own parent, as
// xdg-shell says.
struct HostLineAppTransientFor {
  std::string app_id;
  std::optional<std::string> transient_for;

  friend bool operator==(const HostLineAppTransientFor&,
                         const HostLineAppTransientFor&) = default;
};

// The page anchor a window asked to be laid out at
// (`domicile_toplevel_anchor_v1.set_anchor`), or `None` for none, sent
// whenever it changes.
//
// Sent right after [`HostMessage::AppAppeared`] when set before the first
// frame. The name means what the shell says it does; a shell with no
// anchor of that name lays the window out as any other. See
// `docs/architecture/WINDOW-COMPOSITING.md#anchored-windows`.
struct HostLineAppAnchored {
  std::optional<std::string> anchor;
  std::string app_id;

  friend bool operator==(const HostLineAppAnchored&,
                         const HostLineAppAnchored&) = default;
};

// The launch a window answered: it activated with the token the
// compositor minted for a [`ChromeMessage::Spawn`] that named a `from`.
//
// Sent right after [`HostMessage::AppAppeared`] when the window activated
// before its first frame, and when it activates after. A running app
// launched again raises its window with the new launch's token, so a
// window names the latest launch that raised it. A client that never
// activates with its token names none.
struct HostLineAppLaunchedFrom {
  std::string app_id;
  std::string from;

  friend bool operator==(const HostLineAppLaunchedFrom&,
                         const HostLineAppLaunchedFrom&) = default;
};

// Whether a window wants attention, sent whenever that changes.
//
// Set when the compositor drops the window's `xdg-activation` request
// (see [`HostMessage::FocusRequested`]), unless it holds the keyboard.
// Cleared when it gets the keyboard. Sent right after
// [`HostMessage::AppAppeared`] when set.
struct HostLineAppUrgent {
  std::string app_id;
  bool urgent = false;

  friend bool operator==(const HostLineAppUrgent&,
                         const HostLineAppUrgent&) = default;
};

// A client went away; the chrome should unmount its `<app>` element.
struct HostLineAppClosed {
  std::string app_id;

  friend bool operator==(const HostLineAppClosed&,
                         const HostLineAppClosed&) = default;
};

// A cursor a client can ask for, named as the CSS `cursor` keyword the chrome
// applies. These are the shapes `wp_cursor_shape_v1` defines, plus
// [`CursorShape::None`] for a client that hides the cursor entirely.
enum class CursorShape {
  kNone,
  kDefault,
  kContextMenu,
  kHelp,
  kPointer,
  kProgress,
  kWait,
  kCell,
  kCrosshair,
  kText,
  kVerticalText,
  kAlias,
  kCopy,
  kMove,
  kNoDrop,
  kNotAllowed,
  kGrab,
  kGrabbing,
  kEResize,
  kNResize,
  kNeResize,
  kNwResize,
  kSResize,
  kSeResize,
  kSwResize,
  kWResize,
  kEwResize,
  kNsResize,
  kNeswResize,
  kNwseResize,
  kColResize,
  kRowResize,
  kAllScroll,
  kZoomIn,
  kZoomOut,
};

// A cursor a client drew on its own surface, in
// [`HostMessage::AppCursor`].
struct AppCursorImage {
  // The point that clicks, from the top left, in logical pixels.
  std::array<int32_t, 2> hotspot = {};
  // A PNG of the surface's buffer, in padded base64.
  std::string png;
  // Buffer pixels per logical pixel: the surface's buffer scale.
  int32_t scale = 0;

  friend bool operator==(const AppCursorImage&,
                         const AppCursorImage&) = default;
};

// The cursor a client asked for over its surface, for the chrome to apply
// to the app's element.
//
// `image` is a cursor the client drew itself, which a game, image editor
// or VM viewer does. `cursor` is then [`CursorShape::Default`], which an
// engine that does not read `image` shows instead.
struct HostLineAppCursor {
  std::string app_id;
  CursorShape cursor;
  std::optional<AppCursorImage> image;

  friend bool operator==(const HostLineAppCursor&,
                         const HostLineAppCursor&) = default;
};

// What a client asked the pointer to do over its window.
enum class PointerConstraint {
  kLock,
  kConfine,
};

// A rectangle of a window's surface, in its surface-local units.
struct SurfaceRect {
  int32_t height = 0;
  int32_t width = 0;
  int32_t x = 0;
  int32_t y = 0;

  friend bool operator==(const SurfaceRect&, const SurfaceRect&) = default;
};

// The window under the pointer asked to lock the pointer in place or
// confine it to the window (`zwp_pointer_constraints_v1`), or `None` once
// that ask ended: the client withdrew it or the pointer left the window.
//
// Only the window under the pointer is offered one. The page answers
// with [`ChromeMessage::PointerConstrained`].
//
// `region` is the part of the window the constraint holds, as
// non-overlapping rectangles of its surface; `None` for the whole
// window, and always `None` with no constraint. A confined pointer stays
// inside it; a lock begins only inside it.
struct HostLineAppPointerConstraint {
  std::string app_id;
  std::optional<PointerConstraint> constraint;
  std::optional<std::vector<SurfaceRect>> region;

  friend bool operator==(const HostLineAppPointerConstraint&,
                         const HostLineAppPointerConstraint&) = default;
};

// A window or popup reached the screen: viz showed its first frame, or
// the first frame its client drew after a configure changed its size.
//
// Sent once for each. A move, a configure at the same size and a hidden
// window shown again send nothing.
struct HostLineAppPresented {
  std::string app_id;

  friend bool operator==(const HostLineAppPresented&,
                         const HostLineAppPresented&) = default;
};

// The compositor marked a window `suspended` (`xdg_toplevel`), or cleared
// it.
//
// A window is suspended while the page reports it hidden
// ([`ChromeMessage::SetAppBounds`] with no area) and no cast shows it.
// Sent on each change.
struct HostLineAppSuspended {
  std::string app_id;
  bool suspended = false;

  friend bool operator==(const HostLineAppSuspended&,
                         const HostLineAppSuspended&) = default;
};

// Which modifier keys are held, sent whenever that changes.
//
// The chrome loses `wl_keyboard.modifiers` once a window has focus, but
// still needs them, for example for Alt-drag. Only modifiers are
// reported, never other keys. A newly connected chrome is not caught up.
// The focused client still receives the keys.
struct HostLineModifiers {
  bool alt = false;
  bool ctrl = false;
  bool logo = false;
  bool shift = false;

  friend bool operator==(const HostLineModifiers&,
                         const HostLineModifiers&) = default;
};

// Whether a monitor scans out with a variable refresh rate (adaptive sync,
// FreeSync, G-Sync Compatible). See `docs/DISPLAYS.md#adaptive-sync`.
enum class AdaptiveSync {
  kUnsupported,
  kOff,
  kOn,
};

// Whether a monitor is driven in HDR10: BT.2020 primaries with the PQ
// transfer function. See `docs/COLOR.md`.
enum class DisplayHdr {
  kUnsupported,
  kOff,
  kOn,
};

// How a monitor is rotated, in the config file and on the wire.
//
// Matches the `wl_output.transform` rotations, which count counterclockwise:
// `rotate-90` turns content a quarter counterclockwise, for a panel turned a
// quarter clockwise. kanshi and sway use the same numbers. Rotations only;
// nothing needs flips.
//
// Renamed per variant because serde's kebab-case would write `rotate270`.
enum class DisplayTransform {
  kNormal,
  kRotate90,
  kRotate180,
  kRotate270,
};

// One display, in logical units (CSS pixels).
//
// Positions share one desktop-wide space whose origin is the top-left of the
// displays' bounding box, so they are never negative.
struct DisplayInfo {
  // Whether the monitor scans out with a variable refresh rate.
  AdaptiveSync adaptive_sync = AdaptiveSync::kUnsupported;
  // Whether the monitor is driven in HDR10. See `docs/COLOR.md`.
  DisplayHdr hdr = DisplayHdr::kUnsupported;
  // The monitor's mode in physical pixels, before rotation.
  //
  // Informational only; the engine rotates and scales each monitor's slice
  // itself. A portrait 4K panel is `mode: [3840, 2160]` and
  // `size: [1800, 3200]`.
  std::array<uint32_t, 2> mode = {0, 0};
  // What the shell addresses this display by, e.g. `<Screen name="left">`.
  std::string name;
  // The panel's peak luminance from its EDID, in cd/m². Zero when it
  // reports none.
  uint32_t peak_luminance = 0;
  // Its top-left corner in the desktop's coordinate space.
  std::array<int32_t, 2> position = {};
  // The rate the monitor scans out at, in mHz, as `wl_output.mode` states
  // it. Zero when unknown.
  uint32_t refresh_mhz = 0;
  // The `wl_output` scale advertised to clients on this display.
  //
  // Not the chrome's own render scale: the chrome is one page with one
  // `devicePixelRatio`.
  uint32_t scale = 0;
  // While [`DisplayHdr::On`], the luminance SDR content's white is shown
  // at, in cd/m². Zero otherwise.
  uint32_t sdr_white = 0;
  // Its width and height, logical, after rotation.
  std::array<uint32_t, 2> size = {};
  // How the monitor is rotated.
  DisplayTransform transform = DisplayTransform::kNormal;

  friend bool operator==(const DisplayInfo&, const DisplayInfo&) = default;
};

// The desktop's displays, as regions of the single chrome page.
//
// Sent after `welcome` and whenever the layout changes. Latest wins; a
// broadcast can reach a connection before its `welcome`. The compositor
// always sends at least one display. An empty list comes only from a
// host with no desktop described, such as unit tests or the `domicile`
// daemon.
struct HostLineDisplays {
  std::vector<DisplayInfo> displays;

  friend bool operator==(const HostLineDisplays&,
                         const HostLineDisplays&) = default;
};

// The results of a [`ChromeMessage::SearchFiles`].
//
// `query` echoes the request so a shell can drop stale answers. `files`
// holds the first matches as paths relative to home, in byte order, with
// directories ending in `/`; pass one to `spawn` unchanged. `matched` is
// the total count.
//
// `indexing` is true while the index is still being built. The shell
// must not treat missing results as absent files then, and should ask
// again; see `packages/shell-manganese`'s launcher.
struct HostLineFoundFiles {
  std::vector<std::string> files;
  bool indexing = false;
  uint32_t matched = 0;
  std::string query;

  friend bool operator==(const HostLineFoundFiles&,
                         const HostLineFoundFiles&) = default;
};

// Whether the desktop is drawn dark or light, in the config file and on the
// wire.
//
// There is no "follow the system" option: the chrome is the system, so there
// is nothing to follow. Clients follow this value through the settings
// portal; see `domicile-portal-settings`.
enum class Theme {
  kDark,
  kLight,
};

// The desktop's current theme.
//
// Sent on connect, when a config reload changes `theme`, and to every
// chrome after [`ChromeMessage::SetTheme`]. There is no "follow the
// system" value because Domicile is the system; see [`Theme`].
struct HostLineTheme {
  Theme theme;

  friend bool operator==(const HostLineTheme&, const HostLineTheme&) = default;
};

// The theme the windows now use.
//
// The second half of [`HostMessage::Theme`]. Windows switch once every
// chrome has sent [`ChromeMessage::ThemeCaptured`]; this is sent after
// they had a chance to repaint, or after
// `domicile_host::theme_turnover::REPAINT_WITHIN`. The browser process
// uses it for its own pages, and the shell ends its wipe on it. Also sent
// on connect.
struct HostLineWindowsTheme {
  Theme theme;

  friend bool operator==(const HostLineWindowsTheme&,
                         const HostLineWindowsTheme&) = default;
};

// An XCursor theme at a size.
struct CursorTheme {
  // The theme's directory name, such as `Adwaita`.
  std::string name;
  // In logical pixels.
  uint16_t size = 0;

  friend bool operator==(const CursorTheme&, const CursorTheme&) = default;
};

// When the pointer is hidden. It shows again on the next pointer input.
struct CursorHiding {
  // Milliseconds without pointer input, or absent for no timeout.
  std::optional<uint32_t> after_ms;
  // Whether a typing key press hides it.
  bool when_typing = false;

  friend bool operator==(const CursorHiding&, const CursorHiding&) = default;
};

// The config's `theme` keys besides `mode`, which the Settings portal also
// serves applications in `org.freedesktop.appearance`.
struct Appearance {
  // `"#rrggbb"`, or absent to keep the shell's own accent.
  std::optional<std::string> accent_color;
  // The XCursor theme the browser process draws the pointer from, or
  // absent for Chromium's own art. The page never sees it.
  std::optional<CursorTheme> cursor;
  // When the browser process hides the pointer, or absent to never hide
  // it. The page never sees it.
  std::optional<CursorHiding> cursor_hiding;
  bool high_contrast = false;
  bool reduced_motion = false;

  friend bool operator==(const Appearance&, const Appearance&) = default;
};

// The config's accent color, contrast and reduced motion, for the shell
// to follow as the Settings portal's clients do, and its pointer theme,
// for the browser process. Sent on connect and when a reload changes it.
struct HostLineAppearance : Appearance {

  friend bool operator==(const HostLineAppearance&,
                         const HostLineAppearance&) = default;
};

// One clipboard history entry.
struct ClipboardEntry {
  // Whether this is what the clipboard holds. Only the newest entry can
  // be, and none is after the current entry is removed, until the next
  // copy or restore.
  bool current = false;
  // The id [`ChromeMessage::CopyClipboardEntry`] and
  // [`ChromeMessage::RemoveClipboardEntry`] use.
  //
  // Never reused, so a stale id matches nothing. Not a position. 32 bits
  // because the browser process carries it in a `base::Value`, whose
  // integers are signed 32-bit.
  uint32_t id = 0;
  // Whether the copy is an image with no text, so a shell can draw it as
  // one. Its `preview` then names its size or format.
  bool image = false;
  // A possibly truncated preview of the copied text, or the size of a
  // copied image with no text (`Image, 1920 × 1080`).
  //
  // Long entries are cut at
  // `domicile_host::clipboard::PREVIEW_CHARACTERS`; restoring the entry
  // always restores the whole copy.
  std::string preview;
  // A small picture of a copied image with no text, as a PNG `data:` URL,
  // at most `domicile_host::thumbnail::LONGEST_SIDE` pixels a side.
  // Absent for text, and for an image the compositor could not read.
  std::optional<std::string> thumbnail;

  friend bool operator==(const ClipboardEntry&,
                         const ClipboardEntry&) = default;
};

// The clipboard history, newest first.
//
// Only the compositor sees `wl_data_device.set_selection`, and a
// selection normally dies with its client, so the history lives here.
// Pushed on every change and on connect.
//
// Entries carry previews, not full contents, to limit what reaches the
// page (copied passwords included); [`ChromeMessage::CopyClipboardEntry`]
// restores the full text. Text selections only. The history is in memory
// only, so it starts empty.
struct HostLineClipboard {
  std::vector<ClipboardEntry> entries;

  friend bool operator==(const HostLineClipboard&,
                         const HostLineClipboard&) = default;
};

// An agent asking the user for a window, in [`AgentSeat::asking`].
struct WindowAsk {
  // Why, in the agent's words.
  std::string why;
  // The window, by the id [`AgentSeat::holds`] would name it by.
  std::string window;

  friend bool operator==(const WindowAsk&, const WindowAsk&) = default;
};

// An agent seat, in [`HostMessage::Seats`].
struct AgentSeat {
  // The window the agent asks the user for, until they answer
  // ([`ChromeMessage::AskForWindow`]).
  std::optional<WindowAsk> asking;
  // The window the agent's keyboard is in.
  std::optional<std::string> focused;
  // The windows the seat holds: the one its keyboard is in, the one its
  // pointer is in, and every other window it used this session, but those
  // in `taken`. A window appears in one seat's `holds` at most. See
  // `docs/architecture/AGENT-SEATS.md`.
  std::vector<std::string> holds;
  // The seat's id, `agent-<session>`, as `domicile agent` prints the
  // session.
  std::string id;
  // The agent's name, as it asked to be let in (`Claude Code`).
  std::string name;
  // Where the agent's pointer is, in desk coordinates (those of
  // [`HostMessage::Displays`] bounds). Absent before it first points.
  std::optional<std::array<double, 2>> pointer;
  // The windows the user took from this agent, which it can't drive
  // until [`ChromeMessage::GiveBack`].
  std::vector<std::string> taken;

  friend bool operator==(const AgentSeat&, const AgentSeat&) = default;
};

// The agent seats on the desk, each driving its own pointer and
// keyboard beside the user's. See `docs/architecture/AGENT-SEATS.md`.
//
// The user's own seat is not listed: it holds every window no agent
// seat does. Pushed whenever a seat comes, goes, moves its pointer or
// focus, or a window is taken or given back; and on connect.
struct HostLineSeats {
  std::vector<AgentSeat> seats;

  friend bool operator==(const HostLineSeats&, const HostLineSeats&) = default;
};

// One system tray icon.
struct TrayItem {
  // The bus name the item answers on, unique or well-known.
  std::string bus;
  // The icon as a `data:` URL, using the attention icon when the item needs
  // attention. Absent when none could be drawn.
  std::optional<std::string> icon;
  // The id [`ChromeMessage::ActivateTrayItem`] uses.
  //
  // The StatusNotifierItem `Id`, which survives an application restart so a
  // shell can keep the icon's position. Duplicates get `#2`, `#3` and so
  // on; an item with no `Id` uses its bus name and object path.
  std::string id;
  // Its `ItemIsMenu` property: the item only has a menu, so a primary click
  // should open it rather than send `Activate`.
  bool item_is_menu = false;
  // The object path of its `com.canonical.dbusmenu` menu, on `bus`: its
  // `Menu` property. Absent when it has none.
  std::optional<std::string> menu;
  // The icon's label: its tooltip title, else `Title`, else `Id`. Never
  // empty.
  std::string title;

  friend bool operator==(const TrayItem&, const TrayItem&) = default;
};

// Every system tray icon, in registration order.
//
// The compositor is the StatusNotifierItem host on the session bus; see
// `crate::tray` in `domicile-compositor`. Pushed as the full list on any
// change and on connect. Items whose status is `Passive` are omitted, as
// every tray does.
struct HostLineTray {
  std::vector<TrayItem> items;

  friend bool operator==(const HostLineTray&, const HostLineTray&) = default;
};

// One button of a [`Notification`].
struct NotificationAction {
  // The key [`ChromeMessage::InvokeNotificationAction`] uses.
  std::string key;
  // What the button says.
  std::string label;

  friend bool operator==(const NotificationAction&,
                         const NotificationAction&) = default;
};

// A notification's `urgency` hint.
enum class Urgency {
  kLow,
  kNormal,
  kCritical,
};

// One notification.
struct Notification {
  // Its buttons, in the application's order. The `default` action is
  // excluded; see [`Notification::clickable`]. An `inline-reply` action is
  // a reply field labeled `label`, answered with
  // [`ChromeMessage::ReplyToNotification`].
  std::vector<NotificationAction> actions;
  // The sender's name. May be empty.
  std::string app_name;
  // The body as plain text; the compositor strips the spec's markup.
  std::string body;
  // The browser window whose page sent it, as the engine names it in
  // `x-domicile-browser-window`. Absent for anything else.
  std::optional<std::string> browser_window;
  // Whether the application offered a `default` action.
  bool clickable = false;
  // The notification's image, else its application's icon, as a `data:`
  // URL. Absent when neither could be drawn.
  std::optional<std::string> icon;
  // The id `Notify` returned, used by
  // [`ChromeMessage::DismissNotifications`] and
  // [`ChromeMessage::InvokeNotificationAction`]. A replaced notification
  // keeps its id.
  uint32_t id = 0;
  // The one-line summary. May be empty.
  std::string summary;
  // Arrival or last replacement time, in Unix milliseconds on the
  // compositor's clock.
  uint64_t time = 0;
  // Requested display time in milliseconds; `0` means until dismissed.
  // Absent when left to the server (the shell).
  std::optional<uint32_t> timeout_ms;
  Urgency urgency;

  friend bool operator==(const Notification&, const Notification&) = default;
};

// Every notification not yet dismissed, oldest first.
//
// The compositor is the `org.freedesktop.Notifications` server, which
// also receives Chrome's Web Notifications; see `crate::notifications`
// in `domicile-compositor`. Pushed as the full list on any change and on
// connect. The shell works out which are new.
struct HostLineNotifications {
  std::vector<Notification> items;

  friend bool operator==(const HostLineNotifications&,
                         const HostLineNotifications&) = default;
};

// Whether the desktop is idle.
//
// `true` after `idle.blank_after_seconds` without input; `false` when
// input resumes. Decided by `crate::idle` in `domicile-compositor`.
// Sent on each change and on connect, so a reloaded page knows the state.
//
// It goes out with the blanking modeset, not before it. Use it to
// prepare what shows when the screens return. A shell that acts sooner
// listens with [`SystemRequest::IdleBeforeBlanking`].
//
// Not sent at all when blanking is not configured. Idle is not locked;
// see [`HostMessage::Locked`].
struct HostLineIdle {
  bool idle = false;

  friend bool operator==(const HostLineIdle&, const HostLineIdle&) = default;
};

// Whether the desktop is locked.
//
// While `true`, the compositor drops all forwarded input instead of
// injecting it (see `crate::lock` in `domicile-compositor`), so a page
// reload, an engine crash or an edited shell cannot unlock it. The page
// still receives its own keys, which is how it collects the passphrase
// for [`ChromeMessage::Unlock`]. Sent on each change and on connect.
struct HostLineLocked {
  bool locked = false;

  friend bool operator==(const HostLineLocked&,
                         const HostLineLocked&) = default;
};

// Who holds the keyboard: an app, or the chrome (`None`).
//
// Focus also moves without `focus_app`, for example on a click or when a
// focused client exits. Sent to every chrome on each change, and with the
// catch-up a newly connected chrome receives.
struct HostLineFocusChanged {
  // `None` means the chrome holds the keyboard.
  std::optional<std::string> app_id;

  friend bool operator==(const HostLineFocusChanged&,
                         const HostLineFocusChanged&) = default;
};

// A client asked for keyboard focus; nothing has moved yet.
//
// The shell decides: it answers with `focus_app` or ignores the request,
// so it can stop windows stealing focus. Clients ask through
// `xdg-activation`. Not sent for clicks, which the page handles itself;
// see `APP_FOCUS_REQUESTED_EVENT` in `@domicile-desktop/sdk`.
struct HostLineFocusRequested {
  std::string app_id;

  friend bool operator==(const HostLineFocusRequested&,
                         const HostLineFocusRequested&) = default;
};

// Messages sent from the host to the chrome (in-page client).
// Which one its `type` names.
using HostLine = std::variant<
    HostLineKeymap,
    HostLineExtensions,
    HostLineBrowserProfiles,
    HostLineForceDark,
    HostLineSpellcheck,
    HostLineInputMethod,
    HostLineScreenReaderGrabs,
    HostLineAgentInput,
    HostLineComposition,
    HostLineKeyPassed,
    HostLineWelcome,
    HostLineAppTitled,
    HostLineAppDesktopId,
    HostLineAppInhibitsShortcuts,
    HostLineAppAppeared,
    HostLineBrowserToplevelIds,
    HostLineAppMinSize,
    HostLineAppMaxSize,
    HostLinePopupPlaced,
    HostLineAppResized,
    HostLineAppTransientFor,
    HostLineAppAnchored,
    HostLineAppLaunchedFrom,
    HostLineAppUrgent,
    HostLineAppClosed,
    HostLineAppCursor,
    HostLineAppPointerConstraint,
    HostLineAppPresented,
    HostLineAppSuspended,
    HostLineModifiers,
    HostLineDisplays,
    HostLineFoundFiles,
    HostLineTheme,
    HostLineWindowsTheme,
    HostLineAppearance,
    HostLineClipboard,
    HostLineSeats,
    HostLineTray,
    HostLineNotifications,
    HostLineIdle,
    HostLineLocked,
    HostLineFocusChanged,
    HostLineFocusRequested>;

// Each enum's value by its name on the wire.
std::string_view NameOf(SiteAccessMode value);
std::string_view NameOf(AdBlocking value);
std::string_view NameOf(CursorShape value);
std::string_view NameOf(PointerConstraint value);
std::string_view NameOf(AdaptiveSync value);
std::string_view NameOf(DisplayHdr value);
std::string_view NameOf(DisplayTransform value);
std::string_view NameOf(Theme value);
std::string_view NameOf(Urgency value);

// `line` as the HostLine its `type` names, or where and why it is not
// one. A `type` this engine does not read is an error too: ask
// ReadsHostLine first.
base::expected<HostLine, std::string> ReadHostLine(
    const base::DictValue& line);

// Whether `type` is a line ReadHostLine reads.
bool ReadsHostLine(std::string_view type);

// The `type` each line ReadHostLine reads has, by its struct.
template <typename Line>
inline constexpr std::string_view kTypeOf = std::string_view();
template <>
inline constexpr std::string_view kTypeOf<HostLineKeymap> =
    "keymap";
template <>
inline constexpr std::string_view kTypeOf<HostLineExtensions> =
    "extensions";
template <>
inline constexpr std::string_view kTypeOf<HostLineBrowserProfiles> =
    "browser_profiles";
template <>
inline constexpr std::string_view kTypeOf<HostLineForceDark> =
    "force_dark";
template <>
inline constexpr std::string_view kTypeOf<HostLineSpellcheck> =
    "spellcheck";
template <>
inline constexpr std::string_view kTypeOf<HostLineInputMethod> =
    "input_method";
template <>
inline constexpr std::string_view kTypeOf<HostLineScreenReaderGrabs> =
    "screen_reader_grabs";
template <>
inline constexpr std::string_view kTypeOf<HostLineAgentInput> =
    "agent_input";
template <>
inline constexpr std::string_view kTypeOf<HostLineComposition> =
    "composition";
template <>
inline constexpr std::string_view kTypeOf<HostLineKeyPassed> =
    "key_passed";
template <>
inline constexpr std::string_view kTypeOf<HostLineWelcome> =
    "welcome";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppTitled> =
    "app_titled";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppDesktopId> =
    "app_desktop_id";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppInhibitsShortcuts> =
    "app_inhibits_shortcuts";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppAppeared> =
    "app_appeared";
template <>
inline constexpr std::string_view kTypeOf<HostLineBrowserToplevelIds> =
    "browser_toplevel_ids";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppMinSize> =
    "app_min_size";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppMaxSize> =
    "app_max_size";
template <>
inline constexpr std::string_view kTypeOf<HostLinePopupPlaced> =
    "popup_placed";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppResized> =
    "app_resized";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppTransientFor> =
    "app_transient_for";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppAnchored> =
    "app_anchored";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppLaunchedFrom> =
    "app_launched_from";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppUrgent> =
    "app_urgent";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppClosed> =
    "app_closed";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppCursor> =
    "app_cursor";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppPointerConstraint> =
    "app_pointer_constraint";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppPresented> =
    "app_presented";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppSuspended> =
    "app_suspended";
template <>
inline constexpr std::string_view kTypeOf<HostLineModifiers> =
    "modifiers";
template <>
inline constexpr std::string_view kTypeOf<HostLineDisplays> =
    "displays";
template <>
inline constexpr std::string_view kTypeOf<HostLineFoundFiles> =
    "found_files";
template <>
inline constexpr std::string_view kTypeOf<HostLineTheme> =
    "theme";
template <>
inline constexpr std::string_view kTypeOf<HostLineWindowsTheme> =
    "windows_theme";
template <>
inline constexpr std::string_view kTypeOf<HostLineAppearance> =
    "appearance";
template <>
inline constexpr std::string_view kTypeOf<HostLineClipboard> =
    "clipboard";
template <>
inline constexpr std::string_view kTypeOf<HostLineSeats> =
    "seats";
template <>
inline constexpr std::string_view kTypeOf<HostLineTray> =
    "tray";
template <>
inline constexpr std::string_view kTypeOf<HostLineNotifications> =
    "notifications";
template <>
inline constexpr std::string_view kTypeOf<HostLineIdle> =
    "idle";
template <>
inline constexpr std::string_view kTypeOf<HostLineLocked> =
    "locked";
template <>
inline constexpr std::string_view kTypeOf<HostLineFocusChanged> =
    "focus_changed";
template <>
inline constexpr std::string_view kTypeOf<HostLineFocusRequested> =
    "focus_requested";

}  // namespace domicile::wire

#endif  // COMPONENTS_DOMICILE_COMMON_HOST_LINES_H_
