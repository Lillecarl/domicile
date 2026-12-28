// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_opener.h"

#include "base/check.h"

namespace domicile {

namespace {

// The desk's lives as long as the process.
DeskOpener* g_opener = nullptr;

}  // namespace

// static
DeskOpener* DeskOpener::Get() {
  return g_opener;
}

// static
void DeskOpener::Set(DeskOpener* opener) {
  CHECK(opener);
  g_opener = opener;
}

}  // namespace domicile
