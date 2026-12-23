// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/session_bus_hold.h"

#include <gio/gio.h>
#include <sys/socket.h>
#include <unistd.h>

#include <array>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

// A connection as g_bus_get() gives it, with exit-on-close set, whose other end
// is `peer`.
GDBusConnection* ConnectedTo(int& peer) {
  std::array<int, 2> ends;
  EXPECT_EQ(socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, ends.data()), 0);
  peer = ends[1];
  GSocket* const socket = g_socket_new_from_fd(ends[0], nullptr);
  GSocketConnection* const stream =
      g_socket_connection_factory_create_connection(socket);
  GDBusConnection* const bus = g_dbus_connection_new_sync(
      G_IO_STREAM(stream), /*guid=*/nullptr, G_DBUS_CONNECTION_FLAGS_NONE,
      /*observer=*/nullptr, /*cancellable=*/nullptr, /*error=*/nullptr);
  g_object_unref(stream);
  g_object_unref(socket);
  g_dbus_connection_set_exit_on_close(bus, TRUE);
  return bus;
}

// The bus restarting would otherwise end the desktop: GLib raises SIGTERM.
TEST(SessionBusHoldTest, ABusThatGoesEndsTheHoldAndNotTheProcess) {
  int peer = -1;
  GDBusConnection* const bus = ConnectedTo(peer);
  ASSERT_TRUE(bus);
  bool closed = false;
  HoldSessionBus(bus, base::BindOnce([](bool* closed) { *closed = true; },
                                     base::Unretained(&closed)));
  ASSERT_FALSE(g_dbus_connection_get_exit_on_close(bus));
  EXPECT_FALSE(closed);

  close(peer);
  while (!closed) {
    g_main_context_iteration(/*context=*/nullptr, /*may_block=*/TRUE);
  }
}

// GLib hands out a closed connection as the shared one while a capture still
// holds it.
TEST(SessionBusHoldTest, ABusThatIsClosedIsNotHeld) {
  int peer = -1;
  GDBusConnection* const bus = ConnectedTo(peer);
  ASSERT_TRUE(bus);
  ASSERT_TRUE(g_dbus_connection_close_sync(bus, /*cancellable=*/nullptr,
                                           /*error=*/nullptr));
  bool closed = false;
  HoldSessionBus(bus, base::BindOnce([](bool* closed) { *closed = true; },
                                     base::Unretained(&closed)));
  EXPECT_TRUE(closed);
  close(peer);
}

}  // namespace
}  // namespace domicile
