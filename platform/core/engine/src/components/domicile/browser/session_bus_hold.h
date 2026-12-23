// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_SESSION_BUS_HOLD_H_
#define COMPONENTS_DOMICILE_BROWSER_SESSION_BUS_HOLD_H_

#include <gio/gio.h>

#include "base/functional/callback_forward.h"

namespace domicile {

// Holds `bus`, GLib's shared session bus connection, until it closes, then
// releases it and runs `closed`. Takes the caller's reference.
//
// GLib raises SIGTERM in a process whose shared connection the bus drops. This
// turns that off: the desktop outlives a session bus that restarts. The closed
// connection has to be released, because GLib hands it out as the shared one
// for as long as anyone holds it.
void HoldSessionBus(GDBusConnection* bus, base::OnceClosure closed);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_SESSION_BUS_HOLD_H_
