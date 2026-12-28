// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/session_bus_hold.h"

#include <gio/gio.h>

#include <algorithm>
#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/location.h"
#include "base/logging.h"
#include "base/task/bind_post_task.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"

namespace domicile {

namespace {

// How long until the shared connection is asked for again: when it closes, and
// at most, as each try that finds none waits twice as long as the last. As
// dbus::Bus::Rejoin().
constexpr base::TimeDelta kFirstWait = base::Seconds(1);
constexpr base::TimeDelta kLongestWait = base::Seconds(60);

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

void KeepSessionBusAfter(base::TimeDelta wait);

// Asks for the shared connection, and again after `wait` if there is none.
void AskForSessionBus(base::TimeDelta wait) {
  g_bus_get(
      G_BUS_TYPE_SESSION, /*cancellable=*/nullptr,
      [](GObject*, GAsyncResult* result, gpointer data) {
        const std::unique_ptr<base::TimeDelta> wait(
            static_cast<base::TimeDelta*>(data));
        GError* error = nullptr;
        GDBusConnection* const bus = g_bus_get_finish(result, &error);
        if (!bus) {
          LOG(WARNING) << "domicile: no session bus for GLib yet: "
                       << (error ? error->message : "no error given");
          g_clear_error(&error);
          KeepSessionBusAfter(*wait);
          return;
        }
        // Something else still holds the lost one, so GLib has no other.
        if (g_dbus_connection_is_closed(bus)) {
          g_object_unref(bus);
          KeepSessionBusAfter(*wait);
          return;
        }
        // It says that it closed on the thread that first asked for it, which
        // may be GSettings' own.
        HoldSessionBus(bus, base::BindPostTaskToCurrentDefault(base::BindOnce(
                                &KeepSessionBusAfter, kFirstWait)));
      },
      std::make_unique<base::TimeDelta>(wait).release());
}

void KeepSessionBusAfter(base::TimeDelta wait) {
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(&AskForSessionBus, std::min(wait * 2, kLongestWait)),
      wait);
}

}  // namespace

void KeepSessionBus() {
  AskForSessionBus(kFirstWait);
}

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
