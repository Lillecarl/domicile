// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_SOCKET_PEER_UNITTEST_UTIL_H_
#define COMPONENTS_DOMICILE_BROWSER_SOCKET_PEER_UNITTEST_UTIL_H_

#include <memory>
#include <string>
#include <vector>

#include "base/files/scoped_file.h"
#include "components/domicile/browser/line_framer.h"

namespace net {
class StreamSocket;
class UnixDomainServerSocket;
}  // namespace net

namespace domicile {

// The other end of a connection the engine makes, driven by a test.
class SocketPeer {
 public:
  SocketPeer();
  SocketPeer(const SocketPeer&) = delete;
  SocketPeer& operator=(const SocketPeer&) = delete;
  ~SocketPeer();

  // Takes the next connection to `server`, in place of the one it had.
  void Accept(net::UnixDomainServerSocket& server);

  void Write(const std::string& bytes);

  // Some of what the engine wrote. Fails the test, and is empty, when it hung
  // up.
  std::string Read();

  // The next line the engine wrote, without its newline.
  std::string ReadLine();

  void HangUp();

 private:
  std::unique_ptr<net::StreamSocket> connection_;
  LineFramer framer_;
  std::vector<std::string> lines_;
};

// Connections that fill the queue of the server listening at `path`, so it
// takes no more until Drain().
class FullQueue {
 public:
  explicit FullQueue(const std::string& path);
  FullQueue(const FullQueue&) = delete;
  FullQueue& operator=(const FullQueue&) = delete;
  ~FullQueue();

  // Has `server` accept each and drop it.
  void Drain(net::UnixDomainServerSocket& server);

 private:
  std::vector<base::ScopedFD> waiting_;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_SOCKET_PEER_UNITTEST_UTIL_H_
