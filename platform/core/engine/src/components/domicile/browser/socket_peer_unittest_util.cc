// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/socket_peer_unittest_util.h"

#include <errno.h>
#include <sys/socket.h>

#include <cstddef>
#include <utility>

#include "base/check.h"
#include "base/memory/scoped_refptr.h"
#include "base/test/test_future.h"
#include "net/base/io_buffer.h"
#include "net/base/net_errors.h"
#include "net/base/sockaddr_storage.h"
#include "net/base/sockaddr_util_posix.h"
#include "net/socket/stream_socket.h"
#include "net/socket/unix_domain_server_socket_posix.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

// The result of a net call that may finish now or later.
int Settle(int result, base::test::TestFuture<int>& later) {
  return result == net::ERR_IO_PENDING ? later.Get() : result;
}

}  // namespace

SocketPeer::SocketPeer() = default;
SocketPeer::~SocketPeer() = default;

void SocketPeer::Accept(net::UnixDomainServerSocket& server) {
  base::test::TestFuture<int> accepted;
  ASSERT_EQ(
      Settle(server.Accept(&connection_, accepted.GetCallback()), accepted),
      net::OK);
}

void SocketPeer::Write(const std::string& bytes) {
  auto buffer = base::MakeRefCounted<net::StringIOBuffer>(bytes);
  base::test::TestFuture<int> written;
  ASSERT_EQ(Settle(connection_->Write(buffer.get(), buffer->size(),
                                      written.GetCallback(),
                                      MISSING_TRAFFIC_ANNOTATION),
                   written),
            buffer->size());
}

std::string SocketPeer::Read() {
  auto buffer = base::MakeRefCounted<net::IOBufferWithSize>(4096);
  base::test::TestFuture<int> read;
  const int got = Settle(
      connection_->Read(buffer.get(), buffer->size(), read.GetCallback()),
      read);
  EXPECT_GT(got, 0);
  if (got <= 0) {
    return "";
  }
  return std::string(buffer->data(), static_cast<size_t>(got));
}

std::string SocketPeer::ReadLine() {
  while (lines_.empty()) {
    const std::string bytes = Read();
    if (bytes.empty()) {
      return "";
    }
    lines_ = framer_.Take(bytes);
  }
  std::string line = std::move(lines_.front());
  lines_.erase(lines_.begin());
  return line;
}

void SocketPeer::HangUp() {
  connection_.reset();
}

FullQueue::FullQueue(const std::string& path) {
  net::SockaddrStorage address;
  CHECK(net::FillUnixAddress(path, /*use_abstract_namespace=*/false, &address));
  for (;;) {
    base::ScopedFD waiting(
        socket(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0));
    if (connect(waiting.get(), address.addr(), address.addr_len) != 0) {
      PCHECK(errno == EAGAIN);
      return;
    }
    waiting_.push_back(std::move(waiting));
  }
}

FullQueue::~FullQueue() = default;

void FullQueue::Drain(net::UnixDomainServerSocket& server) {
  for (; !waiting_.empty(); waiting_.pop_back()) {
    SocketPeer().Accept(server);
  }
}

}  // namespace domicile
