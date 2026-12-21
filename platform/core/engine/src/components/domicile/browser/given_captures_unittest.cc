// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/given_captures.h"

#include <cstdint>
#include <optional>
#include <utility>

#include "components/domicile/common/domicile_scheme.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "third_party/blink/public/common/mediastream/media_stream_request.h"
#include "url/gurl.h"
#include "url/origin.h"
#include "url/url_util.h"

namespace domicile {
namespace {

using blink::mojom::MediaStreamRequestResult;
using blink::mojom::MediaStreamType;

// Registers the scheme as the engine does. Unregistered, a domicile:// URL has
// an opaque origin, and no two opaque origins are equal.
class GivenCapturesTest : public testing::Test {
 protected:
  GivenCapturesTest() {
    url::AddStandardScheme(kDomicileScheme, url::SCHEME_WITH_HOST);
  }

 private:
  url::ScopedSchemeRegistryForTests scheme_registry_;
};

url::Origin Camera() {
  return url::Origin::Create(GURL("domicile://app-camera/"));
}

url::Origin Notes() {
  return url::Origin::Create(GURL("domicile://app-notes/"));
}

url::Origin Site() {
  return url::Origin::Create(GURL("https://example.com/"));
}

// One stream with the front camera, and the microphone when `heard`.
blink::mojom::StreamDevicesSetPtr FrontCamera(bool heard) {
  std::optional<blink::MediaStreamDevice> microphone;
  if (heard) {
    microphone = blink::MediaStreamDevice(
        MediaStreamType::DEVICE_AUDIO_CAPTURE, "mic", "Microphone");
  }
  blink::mojom::StreamDevicesSetPtr answer =
      blink::mojom::StreamDevicesSet::New();
  answer->stream_devices.push_back(blink::mojom::StreamDevices::New(
      std::move(microphone),
      blink::MediaStreamDevice(MediaStreamType::DEVICE_VIDEO_CAPTURE, "front",
                               "Front camera")));
  return answer;
}

TEST_F(GivenCapturesTest, AnAllowedRequestGivesEachDeviceItsType) {
  GivenCaptures given;
  given.Answered(given.page(), Camera(), *FrontCamera(/*heard=*/true),
                 MediaStreamRequestResult::OK);

  EXPECT_TRUE(given.Gave(Camera(), MediaStreamType::DEVICE_VIDEO_CAPTURE));
  EXPECT_TRUE(given.Gave(Camera(), MediaStreamType::DEVICE_AUDIO_CAPTURE));
}

TEST_F(GivenCapturesTest, OnlyTheDevicesInTheAnswerAreGiven) {
  GivenCaptures given;
  given.Answered(given.page(), Camera(), *FrontCamera(/*heard=*/false),
                 MediaStreamRequestResult::OK);

  EXPECT_TRUE(given.Gave(Camera(), MediaStreamType::DEVICE_VIDEO_CAPTURE));
  EXPECT_FALSE(given.Gave(Camera(), MediaStreamType::DEVICE_AUDIO_CAPTURE));
}

TEST_F(GivenCapturesTest, ADeniedRequestGivesNothing) {
  GivenCaptures given;
  given.Answered(given.page(), Camera(), *FrontCamera(/*heard=*/true),
                 MediaStreamRequestResult::PERMISSION_DENIED);

  EXPECT_FALSE(given.Gave(Camera(), MediaStreamType::DEVICE_VIDEO_CAPTURE));
}

TEST_F(GivenCapturesTest, ADeviceIsGivenOnlyToTheOriginThatAsked) {
  GivenCaptures given;
  given.Answered(given.page(), Camera(), *FrontCamera(/*heard=*/false),
                 MediaStreamRequestResult::OK);

  EXPECT_FALSE(given.Gave(Notes(), MediaStreamType::DEVICE_VIDEO_CAPTURE));
}

// Chrome stores and checks a site's permission itself.
TEST_F(GivenCapturesTest, ASiteIsGivenNothing) {
  GivenCaptures given;
  given.Answered(given.page(), Site(), *FrontCamera(/*heard=*/true),
                 MediaStreamRequestResult::OK);

  EXPECT_FALSE(given.Gave(Site(), MediaStreamType::DEVICE_VIDEO_CAPTURE));
}

TEST_F(GivenCapturesTest, AFilePageIsGivenNothing) {
  const url::Origin file = url::Origin::Create(GURL("file:///home/notes.html"));
  GivenCaptures given;
  given.Answered(given.page(), file, *FrontCamera(/*heard=*/true),
                 MediaStreamRequestResult::OK);

  EXPECT_FALSE(given.Gave(file, MediaStreamType::DEVICE_VIDEO_CAPTURE));
}

TEST_F(GivenCapturesTest, ANewPageKeepsNothing) {
  GivenCaptures given;
  given.Answered(given.page(), Camera(), *FrontCamera(/*heard=*/true),
                 MediaStreamRequestResult::OK);
  given.Clear();

  EXPECT_FALSE(given.Gave(Camera(), MediaStreamType::DEVICE_VIDEO_CAPTURE));
  EXPECT_FALSE(given.Gave(Camera(), MediaStreamType::DEVICE_AUDIO_CAPTURE));
}

// The shell may answer after the page changed, and the new page may have the
// same origin: that answer was for the old page.
TEST_F(GivenCapturesTest, AnAnswerForTheOldPageGivesTheNewOneNothing) {
  GivenCaptures given;
  const uint64_t asked_on = given.page();
  given.Clear();
  given.Answered(asked_on, Camera(), *FrontCamera(/*heard=*/true),
                 MediaStreamRequestResult::OK);

  EXPECT_FALSE(given.Gave(Camera(), MediaStreamType::DEVICE_VIDEO_CAPTURE));
}

}  // namespace
}  // namespace domicile
