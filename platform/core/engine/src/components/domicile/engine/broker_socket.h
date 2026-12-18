// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_ENGINE_BROKER_SOCKET_H_
#define COMPONENTS_DOMICILE_ENGINE_BROKER_SOCKET_H_

#include <sys/types.h>

#include <optional>
#include <string>

#include "base/time/time.h"
#include "mojo/public/cpp/platform/platform_channel_endpoint.h"

namespace domicile {

// Connects to the browser's broker socket at `path`, or returns an invalid
// endpoint if nothing listens there.
//
// A browser listens again only once it has heard the last compositor go, and
// binds off its UI thread, so a compositor restarted at once dials a socket
// nothing listens on yet. Refused and missing are therefore dialed again for
// up to `wait_for`; any other error fails at once.
//
// The fd is non-blocking, as mojo needs, and close-on-exec. mojo::NamedPlatformChannel's is not, since
// Chromium's own launches close every fd, so each process the compositor
// starts would inherit it: the browser then never sees the compositor go, and
// never listens for the next one.
mojo::PlatformChannelEndpoint ConnectToBroker(const std::string& path,
                                              base::TimeDelta wait_for);

// The process listening at the other end of `endpoint`, a connection
// `ConnectToBroker` made: the browser, which binds the broker socket. Read
// from `SO_PEERCRED`, which the kernel fixed when the browser listened, so it
// names the browser even if it dies before its invitation arrives. Empty if
// the kernel gives no credential.
std::optional<pid_t> ListenerOf(const mojo::PlatformChannelEndpoint& endpoint);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_ENGINE_BROKER_SOCKET_H_
