// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/engine/fence_waits.h"

#include <utility>

#include "base/check.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/location.h"
#include "base/message_loop/message_pump_for_io.h"
#include "base/notreached.h"
#include "base/task/current_thread.h"

namespace domicile {

// One fence, watched until it reads as ready.
class FenceWaits::Watch : public base::MessagePumpForIO::FdWatcher {
 public:
  Watch(base::ScopedFD fence, base::OnceClosure signaled)
      : fence_(std::move(fence)), signaled_(std::move(signaled)) {
    CHECK(base::CurrentIOThread::Get()->WatchFileDescriptor(
        fence_.get(), /*persistent=*/false, base::MessagePumpForIO::WATCH_READ,
        &controller_, this));
  }
  Watch(const Watch&) = delete;
  Watch& operator=(const Watch&) = delete;
  ~Watch() override = default;

  // base::MessagePumpForIO::FdWatcher:
  //
  // `signaled_` destroys this, so it runs last.
  void OnFileCanReadWithoutBlocking(int fd) override {
    std::move(signaled_).Run();
  }
  void OnFileCanWriteWithoutBlocking(int fd) override {
    NOTREACHED() << "domicile: a fence is only watched for reading";
  }

 private:
  // Declared before `controller_`, so the watch stops before the fd closes.
  base::ScopedFD fence_;
  base::MessagePumpForIO::FdWatchController controller_{FROM_HERE};
  base::OnceClosure signaled_;
};

FenceWaits::FenceWaits(Signaled signaled) : signaled_(std::move(signaled)) {}

FenceWaits::~FenceWaits() = default;

// Unretained: `this` owns the watch, whose destruction stops it.
void FenceWaits::Wait(uint64_t ticket, base::ScopedFD fence) {
  CHECK(!watches_.contains(ticket))
      << "domicile: ticket " << ticket << " is already waited for";
  watches_[ticket] = std::make_unique<Watch>(
      std::move(fence),
      base::BindOnce(&FenceWaits::Signal, base::Unretained(this), ticket));
}

void FenceWaits::Signal(uint64_t ticket) {
  watches_.erase(ticket);
  signaled_.Run(ticket);
}

}  // namespace domicile
