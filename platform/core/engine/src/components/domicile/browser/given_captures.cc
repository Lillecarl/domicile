// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/given_captures.h"

#include <optional>

#include "third_party/blink/public/common/mediastream/media_stream_request.h"
#include "url/url_constants.h"

namespace domicile {

GivenCaptures::GivenCaptures() = default;
GivenCaptures::~GivenCaptures() = default;

void GivenCaptures::Answered(uint64_t page,
                             const url::Origin& origin,
                             const blink::mojom::StreamDevicesSet& devices,
                             blink::mojom::MediaStreamRequestResult result) {
  const bool is_site = origin.scheme() == url::kHttpScheme ||
                       origin.scheme() == url::kHttpsScheme;
  if (page != page_ || is_site ||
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
