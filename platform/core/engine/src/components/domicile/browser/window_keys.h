// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_WINDOW_KEYS_H_
#define COMPONENTS_DOMICILE_BROWSER_WINDOW_KEYS_H_

#include <stdint.h>

#include <string>
#include <utility>
#include <vector>

#include "components/domicile/common/forwarded_keys.h"

namespace domicile {

// Where a key goes while a native window may hold the keyboard. The desk's
// focus owner asks for each key the browser receives; see desk_focus.h.
//
// A window's keys leave from the browser, not from the shell's renderer, so
// the window that hears them is the one the owner decided, in input order. A
// release follows its press: it goes to the window the press went to,
// wherever the focus is now, because the seat holds the key for that window.
class WindowKeys {
 public:
  enum class Route {
    // Content delivers it as usual: to the focused page or the shell.
    kPage,
    // To `Decision::window`, through the compositor.
    kWindow,
    // A chord the desktop claimed: the shell hears it as a shortcut, and
    // neither the page nor the window hears the key.
    kShortcut,
    // Nobody: a window's key repeat, or the release of a claimed chord.
    kDrop,
  };

  struct Decision {
    Route route = Route::kPage;
    // The window, for kWindow.
    std::string window;
    // Whether the shell hears that the window got a key press that types:
    // `domicile-key-delivered` on its `<app>`. Not for a modifier.
    bool delivered = false;

    bool operator==(const Decision&) const = default;
  };

  struct Key {
    // The Linux evdev code.
    uint32_t keycode = 0;
    bool pressed = false;
    // A press the platform repeats while the key is held.
    bool repeat = false;
    // Whether the layout makes the key a modifier.
    bool modifier = false;
  };

  WindowKeys();
  WindowKeys(const WindowKeys&) = delete;
  WindowKeys& operator=(const WindowKeys&) = delete;
  ~WindowKeys();

  // Decides `key`. `window` holds the keyboard now, or empty for none.
  // `claimed` is whether the desktop claims this press as a chord, as the
  // caller found it in the shortcut registry; it is read for a press to a
  // window only. A repeat is never claimed: the registry matches a chord on
  // its first press.
  Decision Decide(const Key& key, const std::string& window, bool claimed);

  // Every key held for a window, by keycode, with its window. Their releases
  // will not come: the caller sends each one, once.
  std::vector<std::pair<uint32_t, std::string>> LetGo();

 private:
  ForwardedKeys<std::string> forwarded_;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_WINDOW_KEYS_H_
