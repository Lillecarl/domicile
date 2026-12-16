// Copyright 2026 Tom Mecattaf
// SPDX-License-Identifier: MIT

#include "ui/events/ozone/evdev/domicile/libinput_seat.h"

#include <errno.h>
#include <fcntl.h>
#include <unistd.h>

#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/check.h"
#include "base/compiler_specific.h"
#include "base/logging.h"
#include "base/notreached.h"
#include "base/posix/eintr_wrapper.h"
#include "base/posix/safe_strerror.h"
#include "base/strings/stringprintf.h"
#include "base/task/current_thread.h"
#include "ui/events/ozone/evdev/domicile/in_time_order.h"

namespace ui {

namespace {

// When `event` happened, in microseconds of the clock evdev stamps input
// with, or `std::nullopt` for an event about a device rather than input.
// libinput numbers each kind's events in its own hundred (pointer 400s,
// touch 500s...), so this goes by the hundred, not by name: the libinput
// Chromium builds against lacks the newer names, and a kind's getter logs a
// client bug when handed another kind.
std::optional<uint64_t> TimeOf(libinput_event* event) {
  const int type = libinput_event_get_type(event);
  switch (type - type % 100) {
    case LIBINPUT_EVENT_KEYBOARD_KEY:
      return libinput_event_keyboard_get_time_usec(
          libinput_event_get_keyboard_event(event));
    case LIBINPUT_EVENT_POINTER_MOTION:
      return libinput_event_pointer_get_time_usec(
          libinput_event_get_pointer_event(event));
    case LIBINPUT_EVENT_TOUCH_DOWN:
      return libinput_event_touch_get_time_usec(
          libinput_event_get_touch_event(event));
    case LIBINPUT_EVENT_TABLET_TOOL_AXIS:
      return libinput_event_tablet_tool_get_time_usec(
          libinput_event_get_tablet_tool_event(event));
    case LIBINPUT_EVENT_TABLET_PAD_BUTTON:
      return libinput_event_tablet_pad_get_time_usec(
          libinput_event_get_tablet_pad_event(event));
    case LIBINPUT_EVENT_GESTURE_SWIPE_BEGIN:
      return libinput_event_gesture_get_time_usec(
          libinput_event_get_gesture_event(event));
    case LIBINPUT_EVENT_SWITCH_TOGGLE:
      return libinput_event_switch_get_time_usec(
          libinput_event_get_switch_event(event));
    default:
      // A device added or removed.
      return std::nullopt;
  }
}

}  // namespace

LibInputSeat::LibInputSeat()
    : context_(libinput_path_create_context(&interface_, this)),
      watch_(FROM_HERE) {
  CHECK(context_) << "libinput_path_create_context failed";
  libinput_log_set_handler(context_, LogHandler);
  libinput_log_set_priority(context_, LIBINPUT_LOG_PRIORITY_DEBUG);
}

LibInputSeat::~LibInputSeat() {
  CHECK(paths_.empty());
  watch_.StopWatchingFileDescriptor();
  libinput_unref(context_.ExtractAsDangling());
}

base::expected<libinput_device*, std::string> LibInputSeat::AddDevice(
    const base::ScopedFD& fd,
    const base::FilePath& path) {
  CHECK(fd.is_valid());
  base::ScopedFD authorized(HANDLE_EINTR(fcntl(fd.get(), F_DUPFD_CLOEXEC, 0)));
  if (!authorized.is_valid()) {
    return base::unexpected("cannot retain authorized descriptor: " +
                            base::safe_strerror(errno));
  }
  CHECK(authorized_fds_.try_emplace(path, std::move(authorized)).second);
  auto* device = libinput_path_add_device(context_, path.value().c_str());
  if (!device) {
    authorized_fds_.erase(path);
    return base::unexpected("libinput_path_add_device rejected the device");
  }
  libinput_device_ref(device);
  CHECK(paths_.try_emplace(device, path).second);
  if (!watching_) {
    CHECK(base::CurrentUIThread::Get()->WatchFileDescriptor(
        libinput_get_fd(context_), true, base::MessagePumpForUI::WATCH_READ,
        &watch_, this));
    watching_ = true;
  }
  return device;
}

void LibInputSeat::SetEventHandler(libinput_device* device,
                                   EventHandler handler) {
  CHECK(paths_.contains(device));
  if (handler) {
    handlers_.insert_or_assign(device, std::move(handler));
  } else {
    handlers_.erase(device);
  }
}

void LibInputSeat::RemoveDevice(libinput_device* device) {
  auto entry = paths_.find(device);
  CHECK(entry != paths_.end());
  handlers_.erase(device);
  libinput_path_remove_device(device);
  OnFileCanReadWithoutBlocking(libinput_get_fd(context_));
  libinput_device_unref(device);
  authorized_fds_.erase(entry->second);
  paths_.erase(entry);
}

int LibInputSeat::OpenRestricted(const char* path, int flags, void* data) {
  auto& seat = *static_cast<LibInputSeat*>(data);
  auto authorized = seat.authorized_fds_.find(base::FilePath(path));
  CHECK(authorized != seat.authorized_fds_.end()) << path;
  const int fd =
      HANDLE_EINTR(fcntl(authorized->second.get(), F_DUPFD_CLOEXEC, 0));
  if (fd < 0) {
    const int error = errno;
    PLOG(ERROR) << "Cannot duplicate authorized input descriptor: " << path;
    return -error;
  }
  return fd;
}

void LibInputSeat::CloseRestricted(int fd, void* data) {
  close(fd);
}

void LibInputSeat::LogHandler(libinput* context,
                              libinput_log_priority priority,
                              const char* format,
                              va_list arguments) {
  // libinput owns the printf format and the matching argument list.
  const auto message = UNSAFE_BUFFERS(base::StringPrintV(format, arguments));
  switch (priority) {
    case LIBINPUT_LOG_PRIORITY_DEBUG:
      VLOG(4) << "libinput: " << message;
      break;
    case LIBINPUT_LOG_PRIORITY_INFO:
      VLOG(1) << "libinput: " << message;
      break;
    case LIBINPUT_LOG_PRIORITY_ERROR:
      // libinput reports a device's or kernel's fault, such as a touchpad's
      // touch jump, at its error priority too, and discards what was wrong:
      // the desktop got past it. Its client bugs, such as the engine reading
      // events too slowly, are the engine's and stay errors.
      if (message.find("kernel bug:") != std::string::npos) {
        LOG(WARNING) << "libinput: " << message;
      } else {
        LOG(ERROR) << "libinput: " << message;
      }
      break;
  }
}

void LibInputSeat::OnFileCanReadWithoutBlocking(int fd) {
  // Every device's input waiting now, handed out by when it happened rather
  // than device by device. See `AllInTimeOrder`.
  const std::vector<libinput_event*> events = AllInTimeOrder<libinput_event*>(
      [this](std::vector<libinput_event*>& read,
             std::vector<std::optional<uint64_t>>& times) {
        CHECK_EQ(libinput_dispatch(context_), 0);
        while (auto* event = libinput_get_event(context_)) {
          read.push_back(event);
          times.push_back(TimeOf(event));
        }
      });
  for (libinput_event* event : events) {
    auto handler = handlers_.find(libinput_event_get_device(event));
    // Device-added/removed events and events queued before attach have no
    // converter subscription.
    if (handler != handlers_.end()) {
      handler->second.Run(event);
    }
    libinput_event_destroy(event);
  }
}

void LibInputSeat::OnFileCanWriteWithoutBlocking(int fd) {
  NOTREACHED();
}

}  // namespace ui
