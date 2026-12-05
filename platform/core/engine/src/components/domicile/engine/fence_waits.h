// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_ENGINE_FENCE_WAITS_H_
#define COMPONENTS_DOMICILE_ENGINE_FENCE_WAITS_H_

#include <cstdint>
#include <memory>

#include "base/containers/flat_map.h"
#include "base/files/scoped_file.h"
#include "base/functional/callback.h"

namespace domicile {

// Waits for a window's acquire fences on the engine's thread, which runs an IO
// message pump. A sync_file reads as ready once its fence signals.
//
// The engine sends a fenced frame to viz only once its fence signals, rather
// than have viz's GPU wait on it: Chromium skips that wait when its EGL cannot
// import a sync_file (GLTexturePassthroughOzoneImageRepresentation), and viz
// then draws the compositor's copy half done.
class FenceWaits {
 public:
  // Called with a ticket Wait was given, once its fence signals.
  using Signaled = base::RepeatingCallback<void(uint64_t ticket)>;

  explicit FenceWaits(Signaled signaled);
  FenceWaits(const FenceWaits&) = delete;
  FenceWaits& operator=(const FenceWaits&) = delete;
  // Stops every wait: nothing is reported after.
  ~FenceWaits();

  // Reports `ticket` once `fence` signals, from the message loop.
  void Wait(uint64_t ticket, base::ScopedFD fence);

 private:
  class Watch;

  void Signal(uint64_t ticket);

  Signaled signaled_;
  base::flat_map<uint64_t, std::unique_ptr<Watch>> watches_;
};

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_ENGINE_FENCE_WAITS_H_
