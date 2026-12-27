// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/accessibility_status.h"

#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/scoped_refptr.h"
#include "base/no_destructor.h"
#include "components/dbus/thread_linux/dbus_thread_linux.h"
#include "dbus/bus.h"
#include "dbus/object_path.h"
#include "dbus/object_proxy.h"

namespace domicile {

namespace {

constexpr char kBus[] = "org.a11y.Bus";
constexpr char kPath[] = "/org/a11y/bus";
constexpr char kStatus[] = "org.a11y.Status";
constexpr char kIsEnabled[] = "IsEnabled";

// Orca's own service, which it has for as long as it runs.
constexpr char kOrca[] = "org.gnome.Orca1.Service";

}  // namespace

AccessibilityStatus::AccessibilityStatus(dbus::ObjectProxy* proxy,
                                         base::RepeatingClosure enabled)
    : dbus::PropertySet(proxy,
                        kStatus,
                        base::BindRepeating(&AccessibilityStatus::OnChanged,
                                            base::Unretained(this))),
      enabled_(std::move(enabled)) {
  RegisterProperty(kIsEnabled, &is_enabled_);
}

AccessibilityStatus::~AccessibilityStatus() = default;

void AccessibilityStatus::Watch() {
  ConnectSignals();
  Get(&is_enabled_, base::DoNothing());
}

void AccessibilityStatus::OnChanged(const std::string& name) {
  if (name == kIsEnabled && is_enabled_.value()) {
    enabled_.Run();
  }
}

void WatchAccessibilityStatus(base::RepeatingClosure enabled) {
  static base::NoDestructor<AccessibilityStatus> status(
      dbus_thread_linux::GetSharedSessionBus()->GetObjectProxy(
          kBus, dbus::ObjectPath(kPath)),
      std::move(enabled));
  status->Watch();
}

void WatchOrca(base::RepeatingCallback<void(bool running)> changed) {
  const auto owned = base::BindRepeating(
      [](const base::RepeatingCallback<void(bool running)>& changed,
         const std::string& owner) { changed.Run(!owner.empty()); },
      std::move(changed));
  const scoped_refptr<dbus::Bus> bus = dbus_thread_linux::GetSharedSessionBus();
  bus->ListenForServiceOwnerChange(kOrca, owned);
  bus->GetServiceOwner(kOrca, owned);
}

}  // namespace domicile
