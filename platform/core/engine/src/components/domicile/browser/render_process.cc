// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/render_process.h"

#include "base/notreached.h"
#include "base/process/kill.h"
#include "components/domicile/mojom/web_view_names.mojom-shared.h"

namespace domicile {

// No default, so a new status fails to compile. The ChromeOS, Android and
// Windows statuses do not exist in this Linux-only build.
mojom::WebViewRenderProcess RenderProcessOf(base::TerminationStatus status) {
  switch (status) {
    case base::TERMINATION_STATUS_STILL_RUNNING:
      return mojom::WebViewRenderProcess::kRunning;
    case base::TERMINATION_STATUS_NORMAL_TERMINATION:
      return mojom::WebViewRenderProcess::kCleanExit;
    case base::TERMINATION_STATUS_ABNORMAL_TERMINATION:
      return mojom::WebViewRenderProcess::kAbnormalExit;
    case base::TERMINATION_STATUS_PROCESS_WAS_KILLED:
      return mojom::WebViewRenderProcess::kKilled;
    case base::TERMINATION_STATUS_PROCESS_CRASHED:
      return mojom::WebViewRenderProcess::kCrashed;
    case base::TERMINATION_STATUS_OOM:
      return mojom::WebViewRenderProcess::kOom;
    case base::TERMINATION_STATUS_LAUNCH_FAILED:
      return mojom::WebViewRenderProcess::kLaunchFailed;
    case base::TERMINATION_STATUS_EVICTED_FOR_MEMORY:
      return mojom::WebViewRenderProcess::kMemoryEviction;
    case base::TERMINATION_STATUS_MAX_ENUM:
      NOTREACHED();
  }
  NOTREACHED();
}

}  // namespace domicile
