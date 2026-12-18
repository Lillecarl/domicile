// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/engine/broker_socket.h"

#include <fcntl.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

#include <string>

#include "base/containers/span.h"
#include "base/files/file_path.h"
#include "base/files/scoped_file.h"
#include "base/files/scoped_temp_dir.h"
#include "base/functional/bind.h"
#include "base/threading/thread.h"
#include "base/time/time.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

// How long the tests that expect a connection let the dial wait. Far longer
// than they need, so a slow machine does not fail them.
constexpr base::TimeDelta kPlentyOfTime = base::Seconds(30);

// A socket bound at `path` that nothing listens on yet, as a browser's socket
// file is between a compositor's going and its next invitation.
base::ScopedFD BoundAt(const std::string& path) {
  sockaddr_un address = {.sun_family = AF_UNIX};
  base::span(address.sun_path).copy_prefix_from(base::span(path));
  base::ScopedFD fd(socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0));
  EXPECT_EQ(bind(fd.get(), reinterpret_cast<sockaddr*>(&address),
                 sizeof(address)),
            0);
  return fd;
}

// A socket listening at `path`, as the browser's broker does.
base::ScopedFD ListenAt(const std::string& path) {
  base::ScopedFD fd = BoundAt(path);
  EXPECT_EQ(listen(fd.get(), 1), 0);
  return fd;
}

// `fcntl(command)` of a connection to a listening broker.
int FlagsOfAConnection(int command) {
  base::ScopedTempDir dir;
  EXPECT_TRUE(dir.CreateUniqueTempDir());
  const std::string path = dir.GetPath().Append("broker").value();
  const base::ScopedFD listening = ListenAt(path);

  const mojo::PlatformChannelEndpoint endpoint =
      ConnectToBroker(path, kPlentyOfTime);

  EXPECT_TRUE(endpoint.is_valid());
  return fcntl(endpoint.platform_handle().GetFD().get(), command);
}

// A process the compositor starts must not hold the connection, or the
// browser never hears the compositor go.
TEST(BrokerSocketTest, TheConnectionClosesOnExec) {
  EXPECT_TRUE(FlagsOfAConnection(F_GETFD) & FD_CLOEXEC);
}

// Mojo reads until the socket would block, so a blocking one stalls the IO
// thread, and with it every frame, once nothing is left to read.
TEST(BrokerSocketTest, TheConnectionNeverBlocks) {
  EXPECT_TRUE(FlagsOfAConnection(F_GETFL) & O_NONBLOCK);
}

TEST(BrokerSocketTest, NothingListeningIsNoConnection) {
  base::ScopedTempDir dir;
  ASSERT_TRUE(dir.CreateUniqueTempDir());

  EXPECT_FALSE(
      ConnectToBroker(dir.GetPath().Append("broker").value(), base::TimeDelta())
          .is_valid());
}

// A compositor restarted at once dials before the browser listens again. The
// dial must reach the browser once it does, not fail the compositor's start.
TEST(BrokerSocketTest, ABrowserThatListensLateIsWaitedFor) {
  base::ScopedTempDir dir;
  ASSERT_TRUE(dir.CreateUniqueTempDir());
  const std::string path = dir.GetPath().Append("broker").value();
  const base::ScopedFD bound = BoundAt(path);
  base::Thread browser("browser");
  ASSERT_TRUE(browser.Start());
  browser.task_runner()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce([](int fd) { EXPECT_EQ(listen(fd, 1), 0); }, bound.get()),
      base::Milliseconds(200));

  const mojo::PlatformChannelEndpoint endpoint =
      ConnectToBroker(path, kPlentyOfTime);

  EXPECT_TRUE(endpoint.is_valid());
  browser.Stop();
}

// The browser binds its next socket in the old one's place, so for a moment
// there is no file at all.
TEST(BrokerSocketTest, ASocketBoundLateIsWaitedFor) {
  base::ScopedTempDir dir;
  ASSERT_TRUE(dir.CreateUniqueTempDir());
  const std::string path = dir.GetPath().Append("broker").value();
  base::ScopedFD listening;
  base::Thread browser("browser");
  ASSERT_TRUE(browser.Start());
  browser.task_runner()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(
          [](const std::string& path, base::ScopedFD* listening) {
            *listening = ListenAt(path);
          },
          path, base::Unretained(&listening)),
      base::Milliseconds(200));

  const mojo::PlatformChannelEndpoint endpoint =
      ConnectToBroker(path, kPlentyOfTime);

  EXPECT_TRUE(endpoint.is_valid());
  browser.Stop();
}

// A browser that is gone leaves its socket file refusing for good, and the
// compositor must still fail to start, once the wait is over.
TEST(BrokerSocketTest, ARefusalPastTheWaitIsNoConnection) {
  base::ScopedTempDir dir;
  ASSERT_TRUE(dir.CreateUniqueTempDir());
  const std::string path = dir.GetPath().Append("broker").value();
  const base::ScopedFD bound = BoundAt(path);

  const base::TimeTicks dialed = base::TimeTicks::Now();
  EXPECT_FALSE(ConnectToBroker(path, base::Milliseconds(200)).is_valid());
  EXPECT_GE(base::TimeTicks::Now() - dialed, base::Milliseconds(200));
}

// The browser is named by the connection itself, so a browser that goes
// before it ever answers, as one that crashes at startup does, is still
// named.
TEST(BrokerSocketTest, TheListenerIsNamedEvenOnceItIsGone) {
  base::ScopedTempDir dir;
  ASSERT_TRUE(dir.CreateUniqueTempDir());
  const std::string path = dir.GetPath().Append("broker").value();
  base::ScopedFD listening = ListenAt(path);

  const mojo::PlatformChannelEndpoint endpoint =
      ConnectToBroker(path, kPlentyOfTime);
  ASSERT_TRUE(endpoint.is_valid());
  // Never accepted.
  listening.reset();

  EXPECT_EQ(ListenerOf(endpoint), getpid());
}

}  // namespace
}  // namespace domicile
