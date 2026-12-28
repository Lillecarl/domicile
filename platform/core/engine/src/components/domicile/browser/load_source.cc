// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/load_source.h"

#include <utility>

namespace domicile {

LoadSource::LoadSource() = default;
LoadSource::LoadSource(std::optional<url::Origin> initiator,
                       content::Referrer referrer)
    : initiator(std::move(initiator)), referrer(std::move(referrer)) {}
LoadSource::LoadSource(const LoadSource&) = default;
LoadSource& LoadSource::operator=(const LoadSource&) = default;
LoadSource::~LoadSource() = default;

}  // namespace domicile
