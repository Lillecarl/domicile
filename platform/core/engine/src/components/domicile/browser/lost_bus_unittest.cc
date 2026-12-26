// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

// A call on a D-Bus connection that is lost fails.

#include <dbus/dbus.h>
#include <poll.h>

#include <string>
#include <utility>

#include "base/check.h"
#include "base/check_op.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/location.h"
#include "base/memory/raw_ptr_exclusion.h"
#include "base/memory/scoped_refptr.h"
#include "base/posix/eintr_wrapper.h"
#include "base/run_loop.h"
#include "base/test/task_environment.h"
#include "base/test/test_future.h"
#include "base/threading/thread.h"
#include "dbus/bus.h"
#include "dbus/message.h"
#include "dbus/object_path.h"
#include "dbus/object_proxy.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

constexpr char kInterface[] = "org.example.Test";

// A message bus for one client. It answers every call, and hangs up after the
// first that is not to the bus itself.
class ShortLivedBus {
 public:
  ShortLivedBus() : thread_("ShortLivedBus") {
    server_ = dbus_server_listen("unix:tmpdir=/tmp", nullptr);
    CHECK(server_);
    dbus_server_set_new_connection_function(server_, &OnConnection, this,
                                            nullptr);
    CHECK(dbus_server_set_watch_functions(
        server_, &OnWatch, [](DBusWatch*, void*) {}, [](DBusWatch*, void*) {},
        this, nullptr));
    CHECK(watch_);
    CHECK(thread_.Start());
    thread_.task_runner()->PostTask(
        FROM_HERE,
        base::BindOnce(&ShortLivedBus::Serve, base::Unretained(this)));
  }

  ~ShortLivedBus() {
    thread_.Stop();
    dbus_server_disconnect(server_);
    dbus_server_unref(server_);
  }

  std::string Address() {
    char* const address = dbus_server_get_address(server_);
    std::string copy = address;
    dbus_free(address);
    return copy;
  }

 private:
  static void OnConnection(DBusServer*, DBusConnection* client, void* self) {
    static_cast<ShortLivedBus*>(self)->client_ = dbus_connection_ref(client);
  }

  static dbus_bool_t OnWatch(DBusWatch* watch, void* self) {
    static_cast<ShortLivedBus*>(self)->watch_ = watch;
    return TRUE;
  }

  void Serve() {
    pollfd listening = {.fd = dbus_watch_get_unix_fd(watch_), .events = POLLIN};
    CHECK_EQ(HANDLE_EINTR(poll(&listening, 1, /*timeout=*/-1)), 1);
    CHECK(dbus_watch_handle(watch_, DBUS_WATCH_READABLE));
    CHECK(client_);
    while (!answered_ && dbus_connection_read_write(client_, -1)) {
      while (DBusMessage* const call = dbus_connection_pop_message(client_)) {
        if (dbus_message_get_type(call) == DBUS_MESSAGE_TYPE_METHOD_CALL) {
          Answer(call);
        }
        dbus_message_unref(call);
      }
    }
    dbus_connection_close(client_);
    dbus_connection_unref(client_);
  }

  void Answer(DBusMessage* call) {
    DBusMessage* const reply = dbus_message_new_method_return(call);
    if (dbus_message_is_method_call(call, DBUS_INTERFACE_DBUS, "Hello")) {
      const char* name = ":1.1";
      CHECK(dbus_message_append_args(reply, DBUS_TYPE_STRING, &name,
                                     DBUS_TYPE_INVALID));
    }
    answered_ = dbus_message_has_interface(call, kInterface);
    CHECK(dbus_connection_send(client_, reply, nullptr));
    dbus_connection_flush(client_);
    dbus_message_unref(reply);
  }

  base::Thread thread_;
  // libdbus's, so not raw_ptrs.
  RAW_PTR_EXCLUSION DBusServer* server_ = nullptr;
  RAW_PTR_EXCLUSION DBusWatch* watch_ = nullptr;
  RAW_PTR_EXCLUSION DBusConnection* client_ = nullptr;
  bool answered_ = false;
};

// Whether a call on `proxy` was answered.
bool Call(dbus::ObjectProxy* proxy) {
  dbus::MethodCall call(kInterface, "Call");
  base::test::TestFuture<bool> answered;
  proxy->CallMethod(
      &call, dbus::ObjectProxy::TIMEOUT_USE_DEFAULT,
      base::BindOnce(
          [](base::OnceCallback<void(bool)> told, dbus::Response* response) {
            std::move(told).Run(response != nullptr);
          },
          answered.GetCallback()));
  return answered.Get();
}

TEST(LostBusTest, ACallOnALostConnectionFails) {
  // The bus reads its socket on this thread.
  base::test::TaskEnvironment environment(
      base::test::TaskEnvironment::MainThreadType::IO);
  ShortLivedBus server;
  base::RunLoop lost;
  dbus::Bus::Options options;
  options.bus_type = dbus::Bus::CUSTOM_ADDRESS;
  options.connection_type = dbus::Bus::PRIVATE;
  options.address = server.Address();
  options.disconnected_callback = lost.QuitClosure();
  auto bus = base::MakeRefCounted<dbus::Bus>(std::move(options));
  dbus::ObjectProxy* const proxy =
      bus->GetObjectProxy("org.example.Test", dbus::ObjectPath("/"));
  ASSERT_TRUE(Call(proxy));
  lost.Run();

  EXPECT_FALSE(Call(proxy));

  bus->ShutdownAndBlock();
}

}  // namespace
}  // namespace domicile
