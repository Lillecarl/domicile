// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_SESSION_BUS_HOLD_H_
#define COMPONENTS_DOMICILE_BROWSER_SESSION_BUS_HOLD_H_

#include "base/functional/callback_forward.h"

using GDBusConnection = struct _GDBusConnection;

namespace domicile {

// Keeps GLib's shared session bus connection open for as long as the bus runs,
// then the next one, as HoldSessionBus() does. Doesn't block. Called once, on
// the UI thread.
//
// - GSettings takes the shared connection as soon as the engine reads GNOME's
//   settings, which the first key does, and keeps it.
// - The portal keeps a pick's transient restore token for the connection it was
//   given on. webrtc's capturers use the shared one, which would otherwise
//   close with the picker's, and the capture that restores the pick would ask
//   again.
void KeepSessionBus();

// Holds `bus`, GLib's shared session bus connection, until it closes, then
// releases it and runs `closed`. Takes the caller's reference.
//
// GLib raises SIGTERM in a process whose shared connection the bus drops. This
// turns that off: the desktop outlives a session bus that restarts. Chrome's
// own connection to it is libdbus's, and patch 0410 joins it again. The
// closed connection has to be released, because GLib hands it out as the shared
// one for as long as anyone holds it.
void HoldSessionBus(GDBusConnection* bus, base::OnceClosure closed);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_SESSION_BUS_HOLD_H_
