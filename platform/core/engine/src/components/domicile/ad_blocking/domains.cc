// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/ad_blocking/domains.h"

#include <string>
#include <string_view>

#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "url/gurl.h"

namespace domicile::ad_blocking {

namespace {

using net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES;

std::string_view View(rust::Str text) {
  return std::string_view(text.data(), text.size());
}

// Whether `host` is a host as a URL's is, canonical. adblock-rust asks about
// hosts the lists name as well as requests' hosts, and a list's can be none:
// uBlock Origin's entities, `amazon.*` in `$to=amazon.*`, are not hosts.
// Chromium's registry CHECKs that the host it is handed is canonical, so a
// rule in a list would crash the engine. Nor is an IP address, as in
// `$to=1.2.3.4`: the registry CHECKs that a suffix it is asked about is none.
bool IsCanonical(std::string_view host) {
  if (host.empty()) {
    return false;
  }
  const GURL url(std::string("https://").append(host));
  return url.is_valid() && !url.HostIsIPAddress() && url.host() == host;
}

}  // namespace

size_t domain_length(rust::Str host) {
  // No registrable domain: what adblock-rust's own resolver says of a host
  // it cannot read either.
  if (!IsCanonical(View(host))) {
    return host.size();
  }
  const std::string domain =
      net::registry_controlled_domains::GetDomainAndRegistry(
          View(host), INCLUDE_PRIVATE_REGISTRIES);
  return domain.empty() ? host.size() : domain.size();
}

bool is_public_suffix(rust::Str domain) {
  if (!IsCanonical(View(domain))) {
    return false;
  }
  return net::registry_controlled_domains::HostIsRegistryIdentifier(
      View(domain), INCLUDE_PRIVATE_REGISTRIES);
}

}  // namespace domicile::ad_blocking
