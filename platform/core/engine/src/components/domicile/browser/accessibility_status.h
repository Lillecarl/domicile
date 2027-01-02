// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_ACCESSIBILITY_STATUS_H_
#define COMPONENTS_DOMICILE_BROWSER_ACCESSIBILITY_STATUS_H_

#include <string>

#include "base/functional/callback.h"
#include "dbus/property.h"

namespace dbus {
class ObjectProxy;
}

namespace domicile {

// AT-SPI's `org.a11y.Status` on the session bus. A screen reader sets
// `IsEnabled` when it starts.
//
// Chromium reads it once, as the first window is made, so a desktop would stay
// silent for a screen reader that starts later.
class AccessibilityStatus : public dbus::PropertySet {
 public:
  // Runs `enabled` each time the bus says that accessibility is on. `proxy` is
  // `org.a11y.Bus`'s, and outlives this.
  AccessibilityStatus(dbus::ObjectProxy* proxy, base::RepeatingClosure enabled);
  ~AccessibilityStatus() override;

  // Listens for changes, then asks for the value there is now: a screen reader
  // that starts with the desktop sets it before anyone listens.
  void Watch();

 private:
  void OnChanged(const std::string& name);

  const base::RepeatingClosure enabled_;
  dbus::Property<bool> is_enabled_;
};

// Runs `enabled` on this thread each time the session bus says that
// accessibility is on, for the rest of the process. Doesn't block. Called once,
// on the UI thread.
void WatchAccessibilityStatus(base::RepeatingClosure enabled);

// Runs `changed` on this thread with whether Orca runs: once for now, and each
// time Orca starts or ends, for the rest of the process. Doesn't block. Called
// once, on the UI thread.
//
// `IsEnabled` can't say it. An agent that connects turns that on too, and it
// stays on when Orca starts after the agent.
void WatchOrca(base::RepeatingCallback<void(bool running)> changed);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_ACCESSIBILITY_STATUS_H_
