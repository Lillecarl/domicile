// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_serial.h"

#include <atomic>

namespace domicile {

namespace {

std::atomic<uint64_t> g_next{1};
std::atomic<uint64_t> g_serial{0};

}  // namespace

// static
uint64_t DeskSerial::Next() {
  return g_next.fetch_add(1, std::memory_order_relaxed);
}

// static
uint64_t DeskSerial::Current() {
  return g_serial.load(std::memory_order_acquire);
}

// static
void DeskSerial::Set(uint64_t serial) {
  g_serial.store(serial, std::memory_order_release);
}

}  // namespace domicile
