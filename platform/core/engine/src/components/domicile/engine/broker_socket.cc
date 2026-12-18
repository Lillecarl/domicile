// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/engine/broker_socket.h"

#include <errno.h>
#include <sys/socket.h>
#include <sys/un.h>

#include <utility>

#include "base/check_op.h"
#include "base/containers/span.h"
#include "base/files/scoped_file.h"
#include "base/logging.h"
#include "base/posix/eintr_wrapper.h"
#include "base/threading/platform_thread.h"
#include "base/time/time.h"
#include "mojo/public/cpp/platform/platform_handle.h"

namespace domicile {

namespace {

// How often a dial between two invitations tries again. Binding takes the
// browser a few milliseconds, so this adds at most one step to a restart.
constexpr base::TimeDelta kDialEvery = base::Milliseconds(20);

// Whether `error` is what a browser between two invitations answers:
// refused while its socket file stays and nothing listens on it, or no such
// file for the moment it takes to bind the next one in its place.
bool BetweenInvitations(int error) {
  return error == ECONNREFUSED || error == ENOENT;
}

}  // namespace

mojo::PlatformChannelEndpoint ConnectToBroker(const std::string& path,
                                              base::TimeDelta wait_for) {
  sockaddr_un address = {.sun_family = AF_UNIX};
  CHECK_LT(path.size(), sizeof(address.sun_path))
      << "domicile: the broker socket path is too long: " << path;
  base::span(address.sun_path).copy_prefix_from(base::span(path));

  const base::TimeTicks give_up = base::TimeTicks::Now() + wait_for;
  bool said_so = false;
  while (true) {
    // Non-blocking, as mojo's channel reads until the socket would block: a
    // blocking one stalls the IO thread on the first read with nothing
    // waiting.
    base::ScopedFD fd(
        socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0));
    PCHECK(fd.is_valid()) << "domicile: cannot make a socket for the broker";
    if (HANDLE_EINTR(connect(fd.get(), reinterpret_cast<sockaddr*>(&address),
                             sizeof(address))) == 0) {
      if (said_so) {
        VLOG(1) << "domicile: the browser listens on the broker at "
                     << path << " again";
      }
      return mojo::PlatformChannelEndpoint(
          mojo::PlatformHandle(std::move(fd)));
    }
    const int error = errno;
    if (!BetweenInvitations(error) || base::TimeTicks::Now() >= give_up) {
      errno = error;
      PLOG(ERROR) << "domicile: cannot connect to the broker at " << path
                  << (said_so ? " after waiting for the browser to listen" : "");
      return mojo::PlatformChannelEndpoint();
    }
    if (!said_so) {
      VLOG(1) << "domicile: nothing listens on the broker at " << path
                   << " yet; waiting up to " << wait_for
                   << " for the browser to listen again, as it does once the "
                      "last compositor is gone";
      said_so = true;
    }
    base::PlatformThread::Sleep(kDialEvery);
  }
}

std::optional<pid_t> ListenerOf(const mojo::PlatformChannelEndpoint& endpoint) {
  ucred credential = {};
  socklen_t size = sizeof(credential);
  if (getsockopt(endpoint.platform_handle().GetFD().get(), SOL_SOCKET,
                 SO_PEERCRED, &credential, &size) != 0 ||
      size != sizeof(credential) || credential.pid <= 0) {
    PLOG(ERROR) << "domicile: the broker socket gives no credential for the "
                   "browser on it";
    return std::nullopt;
  }
  return credential.pid;
}

}  // namespace domicile
