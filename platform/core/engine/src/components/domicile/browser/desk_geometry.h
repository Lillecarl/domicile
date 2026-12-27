// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_DESK_GEOMETRY_H_
#define COMPONENTS_DOMICILE_BROWSER_DESK_GEOMETRY_H_

#include <stdint.h>

#include <optional>
#include <vector>

#include "base/time/time.h"
#include "ui/display/display.h"
#include "ui/display/screen_info.h"
#include "ui/display/screen_infos.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/rect.h"

namespace domicile {

// One display and its position on the desk, from the display profile or the
// hardware.
//
// On a tty the shell is one page spanning every display. See
// docs/architecture/ONE-PAGE-FOR-THE-DESK.md.
struct DeskPlace {
  int64_t id = 0;
  // The profile's `desk` rectangle, or the CRTC's rectangle with no profile,
  // in desk logical pixels.
  gfx::Rect desk;
  float scale = 1.0f;
  float refresh_hz = 0.0f;
  // False for a display that sleeps (`domicile sleep-displays <name>`): it
  // keeps its place on the page, but nothing is shown on it.
  bool lit = true;

  friend bool operator==(const DeskPlace&, const DeskPlace&) = default;
};

// The shell page that spans the desk.
struct DeskGeometry {
  // Bounds of all displays in desk logical pixels; the page's viewport.
  gfx::Rect box;
  // The largest display scale, which the page lays out and rasters at.
  float scale = 1.0f;
  // The display whose window loads the page. The fastest lit one, since its
  // BeginFrames drive the page; ties go to the first (the primary).
  int64_t host = 0;
};

// The places to lay the desk out on, among `displays`.
//
// - `lit` is the places the compositor's layout lights, or `std::nullopt` for
//   an empty layout. An empty layout leaves each display where the hardware
//   put it: at its CRTC rectangle, unscaled, as the compositor advertises it.
// - A layout that lights no display is a blank: every screen is off, even
//   when it keeps a sleeping display's place. The desk
//   stays at `before`, the places it was last laid out on, less any display
//   not in `displays`. Its windows and presenters then outlive the blank, and
//   each monitor shows the page's current frame when it lights again.
std::vector<DeskPlace> DeskPlacesKept(
    const std::optional<std::vector<DeskPlace>>& lit,
    const std::vector<DeskPlace>& before,
    const std::vector<display::Display>& displays);

// Whether `lit`, as `DeskPlacesKept` takes it, is a blank: a layout that
// lights no display.
bool IsBlank(const std::optional<std::vector<DeskPlace>>& lit);

// What a reconcile does to the shell's pages.
enum class ShellSleep { kNothing, kHide, kShow };

// What a reconcile does to the shell's pages, by whether the layout is a
// `blank` and whether they are `asleep` already. A blank hides them at every
// reconcile, so a shell window opened during it sleeps too. The first lit
// layout after it shows them.
ShellSleep ShellSleepFor(bool blank, bool asleep);

// A shell page that a blank hides and the next lit layout shows. Over a
// window's page in //chrome/browser/domicile, and over fakes in tests.
class SleepingShellPage {
 public:
  virtual ~SleepingShellPage() = default;

  // The same for a page at every reconcile.
  virtual uintptr_t Id() const = 0;
  // Whether the page has the keyboard in its window.
  virtual bool HasFocus() const = 0;
  virtual void Hide() = 0;
  virtual void Show() = 0;
  // Gives the page the keyboard in its window.
  virtual void Focus() = 0;
};

// How long the shell's pages stay awake after the desk locks, through a blank
// too. As long as the compositor waits between its idle lock and blanking,
// `LOCK_SCREEN_DRAWS_WITHIN` in lock.rs.
inline constexpr base::TimeDelta kLockScreenDrawsWithin = base::Seconds(1);

// Hides the shell's pages through a blank and shows them after it, as
// `ShellSleepFor` says.
//
// A desk that locks in a blank draws its lock screen in the dark. A display
// lights with the last frame it was given, before the page can draw another,
// and a page asleep since before the lock left the unlocked desk there.
//
// A page that had the keyboard when the blank began has it again on waking.
// Hiding a page hides its view's window, aura moves the focus off a hidden
// window, and showing it does not move it back. Otherwise a desk woken from a
// shut lid or a monitor switch has no page taking keys, and the lock screen's
// field takes none until clicked.
class ShellSleeper {
 public:
  ShellSleeper();
  ShellSleeper(const ShellSleeper&) = delete;
  ShellSleeper& operator=(const ShellSleeper&) = delete;
  ~ShellSleeper();

  // Keeps the pages awake for `kLockScreenDrawsWithin` from `now`. The caller
  // reconciles at once and again after that time.
  void Locked(base::TimeTicks now);

  // Hides or shows `pages` for a reconcile at `now`, by whether its layout is
  // a `blank`.
  void Reconcile(bool blank,
                 base::TimeTicks now,
                 const std::vector<SleepingShellPage*>& pages);

 private:
  base::TimeTicks awake_until_;
  bool asleep_ = false;
  // The pages that had the keyboard when the blank hid them.
  std::vector<uintptr_t> focused_;
};

// The desk page's geometry, or `std::nullopt` if no display is lit.
std::optional<DeskGeometry> DeskGeometryOf(const std::vector<DeskPlace>& lit);

// The page's bounds in `place`'s logical pixels, which its window's layers use.
gfx::Rect PageBoundsOn(const DeskPlace& place, const gfx::Rect& box);

// Where a popup the host's window holds goes on another display's window.
//
// `popup` and `page_on_host` are in the host window's logical pixels and
// `page_on_display` in the other display's (`PageBoundsOn`). A popup keeps its
// place on the page, so a <select>'s list opens beside the <select>.
gfx::Rect PopupBoundsOn(const gfx::Rect& popup,
                        const gfx::Rect& page_on_host,
                        const gfx::Rect& page_on_display);

// Each of `lit`'s monitors in `host`'s logical pixels, which its root window
// uses; empty if `host` is not on the desk.
//
// The host's root holds the page's tooltips, and a tooltip must fit on the
// monitor it opens on (`aura::client::kDomicileDeskMonitorsKey`).
std::vector<gfx::Rect> MonitorsOnHost(const std::vector<DeskPlace>& lit,
                                      int64_t host);

// The screens reported to the page. The first is one upright screen the size
// of the desk at the desk's scale, with other fields copied from `like`.
//
// Then one entry per monitor in `lit`, offset from the desk's corner at its
// own scale and labeled `cc::kDomicileDisplayLabel`. The widget uses these to
// raster each monitor's region natively.
display::ScreenInfos DeskScreenInfos(const DeskGeometry& desk,
                                     const std::vector<DeskPlace>& lit,
                                     const display::ScreenInfo& like);

// The screens reported to a popup the page opens, such as a <select>'s list:
// `infos` with the current screen narrowed to the monitor the popup opens on,
// so the popup fits itself on that monitor rather than across the desk.
//
// `infos` are `DeskScreenInfos` placed in screen coordinates, and `popup` is
// the popup's bounds there. It opens on the monitor holding its top left
// corner, where Blink first puts it beside its anchor, else the one it
// overlaps most. The current screen keeps its id and scale: the popup is
// drawn in the desk's window. `infos` are unchanged when no monitor fits.
display::ScreenInfos PopupScreenInfos(display::ScreenInfos infos,
                                      const gfx::Rect& popup);

// The screens reported to a frame in the page, such as a <webview>'s page:
// `infos` with the current screen narrowed to the monitor the frame overlaps
// most, upright or on its side as that monitor is. Video players size
// fullscreen video to `screen`, so the desk's box would crop it.
//
// `infos` and `frame` are as for `PopupScreenInfos`. The current screen keeps
// its id and scale: the frame is drawn in the desk's window. `infos` are
// unchanged when the frame is on no monitor.
display::ScreenInfos FrameScreenInfos(display::ScreenInfos infos,
                                      const gfx::Rect& frame);

// The display in `lit` containing `at` (in `host`'s logical pixels), or `host`
// if none does. `std::nullopt` if `host` is not on the desk.
//
// Needed because the cursor is drawn for its monitor's rotation and scale. A
// warp goes through the host (`PointerCrossingFor`), and aura only redraws the
// cursor when it changes monitors, so the caller must say where it landed.
std::optional<int64_t> WarpLandsOn(const std::vector<DeskPlace>& lit,
                                   int64_t host,
                                   const gfx::Point& at);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_DESK_GEOMETRY_H_
