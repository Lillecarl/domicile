// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef COMPONENTS_DOMICILE_BROWSER_RENDER_PROCESS_H_
#define COMPONENTS_DOMICILE_BROWSER_RENDER_PROCESS_H_

#include "base/process/kill.h"
#include "components/domicile/mojom/web_view_names.mojom-shared.h"

namespace domicile {

// Why a page's renderer went away, from WebContents::GetCrashedStatus.
// kRunning while it has one. `WebViewRenderProcessName` in
// components/domicile/common/web_view_names.h names it.
mojom::WebViewRenderProcess RenderProcessOf(base::TerminationStatus status);

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_BROWSER_RENDER_PROCESS_H_
