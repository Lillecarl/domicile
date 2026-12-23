// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/engine/surface_holds.h"

#include <utility>

#include "base/check.h"
#include "base/check_op.h"

namespace domicile {

SurfaceHolds::SurfaceHolds() = default;

SurfaceHolds::~SurfaceHolds() = default;

void SurfaceHolds::Sent(uint64_t buffer) {
  ++held_[buffer];
}

SurfaceHolds::Return SurfaceHolds::Returned(
    uint64_t buffer,
    int count,
    const std::vector<gpu::SyncToken>& read_done) {
  auto iter = held_.find(buffer);
  CHECK(iter != held_.end()) << "domicile: viz returned a buffer never sent";
  iter->second -= count;
  CHECK_GE(iter->second, 0) << "domicile: viz returned more than it held";
  if (iter->second == 0) {
    held_.erase(iter);
  }
  if (!destroyed_.contains(buffer)) {
    read_done_[buffer] = read_done;
    return Return::kRelease;
  }
  if (held_.contains(buffer)) {
    return Return::kKeep;
  }
  destroyed_.erase(buffer);
  return Return::kDestroy;
}

std::optional<std::vector<gpu::SyncToken>> SurfaceHolds::Destroyed(
    uint64_t buffer) {
  if (held_.contains(buffer)) {
    destroyed_.insert(buffer);
    // From an earlier return. The one still to come has its own.
    read_done_.erase(buffer);
    return std::nullopt;
  }
  auto iter = read_done_.find(buffer);
  if (iter == read_done_.end()) {
    return std::vector<gpu::SyncToken>();
  }
  std::vector<gpu::SyncToken> read_done = std::move(iter->second);
  read_done_.erase(iter);
  return read_done;
}

std::vector<uint64_t> SurfaceHolds::Lost() {
  // Nothing on the next GPU process signals these.
  read_done_.clear();
  std::vector<uint64_t> lost;
  for (auto& [buffer, count] : held_) {
    count = 1;
    lost.push_back(buffer);
  }
  return lost;
}

}  // namespace domicile
