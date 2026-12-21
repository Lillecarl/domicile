// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/given_captures.h"

#include <optional>

#include "components/domicile/common/domicile_scheme.h"
#include "third_party/blink/public/common/mediastream/media_stream_request.h"

namespace domicile {

GivenCaptures::GivenCaptures() = default;
GivenCaptures::~GivenCaptures() = default;

void GivenCaptures::Answered(uint64_t page,
                             const url::Origin& origin,
                             const blink::mojom::StreamDevicesSet& devices,
                             blink::mojom::MediaStreamRequestResult result) {
  // Only an app module's page: a site, a file or an opaque origin keeps
  // asking as Chrome would.
  const bool is_app_page = origin.scheme() == kDomicileScheme;
  if (page != page_ || !is_app_page ||
      result != blink::mojom::MediaStreamRequestResult::OK) {
    return;
  }
  for (const blink::mojom::StreamDevicesPtr& each : devices.stream_devices) {
    for (const std::optional<blink::MediaStreamDevice>& device :
         {each->audio_device, each->video_device}) {
      if (device.has_value()) {
        given_.emplace(origin, device->type);
      }
    }
  }
}

bool GivenCaptures::Gave(const url::Origin& origin,
                         blink::mojom::MediaStreamType type) const {
  return given_.contains({origin, type});
}

void GivenCaptures::Clear() {
  ++page_;
  given_.clear();
}

}  // namespace domicile
