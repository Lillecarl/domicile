// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include <drm_fourcc.h>
#include <drm_mode.h>

#include <memory>

#include "base/memory/scoped_refptr.h"
#include "base/test/task_environment.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/gfx/linux/test/mock_gbm_device.h"
#include "ui/ozone/platform/drm/gpu/drm_framebuffer.h"
#include "ui/ozone/platform/drm/gpu/fake_drm_device.h"

namespace ui {
namespace {

// Format index 0 in each plane's list, as IN_FORMATS gives a modifier.
drm_format_modifier ForFirstFormat(uint64_t modifier) {
  return {.formats = 1, .offset = 0, .pad = 0, .modifier = modifier};
}

DrmFramebuffer::AddFramebufferParams Argb8888(uint64_t modifier) {
  DrmFramebuffer::AddFramebufferParams params;
  params.format = DRM_FORMAT_ARGB8888;
  params.modifier = modifier;
  params.flags = DRM_MODE_FB_MODIFIERS;
  params.width = 2160;
  params.height = 1440;
  params.num_planes = 1;
  params.handles[0] = 1;
  params.strides[0] = 8704;
  return params;
}

class DrmFramebufferOpaqueTest : public testing::Test {
 protected:
  // Haswell's pipe: a primary plane that takes XR24 X-tiled and no AR24, and
  // a cursor plane that takes AR24 only linear.
  void AddHaswellPlanes() {
    drm_->ResetStateWithAllProperties();
    const uint32_t crtc = drm_->AddCrtc().id;
    drm_->AddPlane(crtc, DRM_PLANE_TYPE_PRIMARY, {DRM_FORMAT_XRGB8888},
                   {ForFirstFormat(I915_FORMAT_MOD_X_TILED)});
    drm_->AddPlane(crtc, DRM_PLANE_TYPE_CURSOR, {DRM_FORMAT_ARGB8888},
                   {ForFirstFormat(DRM_FORMAT_MOD_LINEAR)});
    drm_->InitializeState(/*use_atomic=*/true);
  }

  base::test::SingleThreadTaskEnvironment task_environment_;
  scoped_refptr<FakeDrmDevice> drm_ = base::MakeRefCounted<FakeDrmDevice>(
      std::make_unique<MockGbmDevice>());
};

TEST_F(DrmFramebufferOpaqueTest, AFormatNoPlaneTakesTiledScansOutOpaque) {
  AddHaswellPlanes();

  scoped_refptr<DrmFramebuffer> framebuffer = DrmFramebuffer::AddFramebuffer(
      drm_, Argb8888(I915_FORMAT_MOD_X_TILED));

  ASSERT_TRUE(framebuffer);
  EXPECT_EQ(framebuffer->framebuffer_pixel_format(),
            static_cast<uint32_t>(DRM_FORMAT_XRGB8888));
  EXPECT_EQ(framebuffer->opaque_framebuffer_id(),
            framebuffer->framebuffer_id());
  EXPECT_EQ(drm_->get_add_framebuffer_call_count(), 1);
}

TEST_F(DrmFramebufferOpaqueTest, AFormatAPlaneTakesKeepsItsAlpha) {
  AddHaswellPlanes();

  scoped_refptr<DrmFramebuffer> framebuffer =
      DrmFramebuffer::AddFramebuffer(drm_, Argb8888(DRM_FORMAT_MOD_LINEAR));

  ASSERT_TRUE(framebuffer);
  EXPECT_EQ(framebuffer->framebuffer_pixel_format(),
            static_cast<uint32_t>(DRM_FORMAT_ARGB8888));
  EXPECT_NE(framebuffer->opaque_framebuffer_id(),
            framebuffer->framebuffer_id());
}

TEST_F(DrmFramebufferOpaqueTest, PlanesWithoutModifierListsTakeAnyLayout) {
  drm_->ResetStateWithAllProperties();
  const uint32_t crtc = drm_->AddCrtc().id;
  drm_->AddPlane(crtc, DRM_PLANE_TYPE_PRIMARY, {DRM_FORMAT_ARGB8888});
  drm_->InitializeState(/*use_atomic=*/true);

  scoped_refptr<DrmFramebuffer> framebuffer = DrmFramebuffer::AddFramebuffer(
      drm_, Argb8888(I915_FORMAT_MOD_X_TILED));

  ASSERT_TRUE(framebuffer);
  EXPECT_EQ(framebuffer->framebuffer_pixel_format(),
            static_cast<uint32_t>(DRM_FORMAT_ARGB8888));
}

}  // namespace
}  // namespace ui
