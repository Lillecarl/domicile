// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/session_bus_hold.h"

#include <memory>
#include <utility>

#include "base/functional/callback.h"

namespace domicile {

namespace {

// The connection's "closed" signal, which it gives once.
void OnClosed(GDBusConnection* bus,
              gboolean remote_peer_vanished,
              GError* error,
              gpointer closed) {
  std::unique_ptr<base::OnceClosure> run(
      static_cast<base::OnceClosure*>(closed));
  g_object_unref(bus);
  std::move(*run).Run();
}

}  // namespace

void HoldSessionBus(GDBusConnection* bus, base::OnceClosure closed) {
  g_dbus_connection_set_exit_on_close(bus, FALSE);
  // One that closed earlier may have given its signal already.
  if (g_dbus_connection_is_closed(bus)) {
    g_object_unref(bus);
    std::move(closed).Run();
    return;
  }
  // OnClosed() owns it.
  g_signal_connect(bus, "closed", G_CALLBACK(OnClosed),
                   std::make_unique<base::OnceClosure>(std::move(closed))
                       .release());
}

}  // namespace domicile
