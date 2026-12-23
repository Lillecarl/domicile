// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include <memory>
#include <utility>
#include <vector>

#include "base/memory/scoped_refptr.h"
#include "base/test/task_environment.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/display/types/display_constants.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/gfx/geometry/size.h"
#include "ui/gfx/linux/gbm_device.h"
#include "ui/gfx/native_ui_types.h"
#include "ui/ozone/platform/drm/gpu/drm_device_generator.h"
#include "ui/ozone/platform/drm/gpu/drm_device_manager.h"
#include "ui/ozone/platform/drm/gpu/drm_window.h"
#include "ui/ozone/platform/drm/gpu/fake_drm_device.h"
#include "ui/ozone/platform/drm/gpu/hardware_display_controller.h"
#include "ui/ozone/platform/drm/gpu/screen_manager.h"
#include "ui/ozone/public/overlay_surface_candidate.h"

namespace ui {
namespace {

constexpr drmModeModeInfo kMode = {.hdisplay = 6, .vdisplay = 4};

scoped_refptr<FakeDrmDevice> ACardWithNoGbm() {
  auto drm = base::MakeRefCounted<FakeDrmDevice>(/*gbm_device=*/nullptr);
  drm->ResetStateWithDefaultObjects(/*crtc_count=*/1, /*planes_per_crtc=*/1);
  drm->InitializeState(/*use_atomic=*/true);
  return drm;
}

// Lights `drm`'s one CRTC through `screen_manager`.
bool LightUp(const scoped_refptr<FakeDrmDevice>& drm,
             ScreenManager* screen_manager) {
  const uint32_t crtc_id = drm->crtc_property(0).id;
  const uint32_t connector_id = drm->connector_property(0).id;
  screen_manager->AddDisplayController(drm, crtc_id, connector_id);
  std::vector<ControllerConfigParams> controllers_to_enable;
  controllers_to_enable.emplace_back(
      /*display_id=*/1, drm, crtc_id, connector_id, gfx::Point(),
      std::make_unique<drmModeModeInfo>(kMode));
  return screen_manager->ConfigureDisplayControllers(
      controllers_to_enable, {display::ModesetFlag::kTestModeset,
                              display::ModesetFlag::kCommitModeset});
}

// A card with no 3D (2D virtio-gpu, simpledrm) has no GBM. `ScreenManager`
// modesets it with a dumb buffer (patch 0135).
TEST(DrmNoGbmModesetTest, ModesetsADeviceWithNoGbm) {
  // A DrmDevice is deleted on the sequence it was made on.
  base::test::SingleThreadTaskEnvironment task_environment;
  const scoped_refptr<FakeDrmDevice> drm = ACardWithNoGbm();

  auto screen_manager = std::make_unique<ScreenManager>();
  EXPECT_TRUE(LightUp(drm, screen_manager.get()));

  EXPECT_EQ(drm->get_test_modeset_count(), 1);
  EXPECT_EQ(drm->get_commit_modeset_count(), 1);
  HardwareDisplayController* controller =
      screen_manager->GetDisplayController(gfx::Rect(0, 0, 6, 4));
  ASSERT_TRUE(controller);
  EXPECT_TRUE(controller->HasCrtc(drm, drm->crtc_property(0).id));

  screen_manager.reset();
  drm->ResetPlaneManagerForTesting();
}

// Testing an overlay needs a GBM buffer to test it with. Without GBM the
// answer is that it gets no plane.
TEST(DrmNoGbmModesetTest, AnOverlayWithNoGbmGetsNoPlane) {
  // A DrmDevice is deleted on the sequence it was made on.
  base::test::SingleThreadTaskEnvironment task_environment;
  const scoped_refptr<FakeDrmDevice> drm = ACardWithNoGbm();
  auto screen_manager = std::make_unique<ScreenManager>();
  ASSERT_TRUE(LightUp(drm, screen_manager.get()));

  DrmDeviceManager device_manager(/*drm_device_generator=*/nullptr);
  constexpr gfx::AcceleratedWidget kWidget = 1;
  auto window = std::make_unique<DrmWindow>(kWidget, &device_manager,
                                            screen_manager.get());
  window->Initialize();
  window->SetBounds(gfx::Rect(0, 0, kMode.hdisplay, kMode.vdisplay));
  screen_manager->AddWindow(kWidget, std::move(window));
  DrmWindow* lit = screen_manager->GetWindow(kWidget);
  ASSERT_TRUE(lit->GetController());

  OverlaySurfaceCandidate candidate;
  candidate.buffer_size = gfx::Size(kMode.hdisplay, kMode.vdisplay);
  candidate.display_rect = gfx::RectF(kMode.hdisplay, kMode.vdisplay);
  candidate.overlay_handled = true;
  EXPECT_EQ(lit->TestPageFlip({candidate}),
            OverlayStatusList({OVERLAY_STATUS_NOT}));

  screen_manager->RemoveWindow(kWidget)->Shutdown();
  screen_manager.reset();
  drm->ResetPlaneManagerForTesting();
}

}  // namespace
}  // namespace ui
