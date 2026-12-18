// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/renderer/page_matches_agent.h"

#include <optional>
#include <utility>

#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/time/time.h"
#include "base/values.h"
#include "components/domicile/browser/page_matches.h"
#include "content/public/renderer/render_frame.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "third_party/blink/public/common/associated_interfaces/associated_interface_registry.h"
#include "third_party/blink/public/mojom/script/script_evaluation_params.mojom-shared.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/public/web/web_script_execution_callback.h"
#include "third_party/blink/public/web/web_script_source.h"

namespace domicile {

// static
void PageMatchesAgent::Attach(content::RenderFrame* frame) {
  new PageMatchesAgent(frame);
}

PageMatchesAgent::PageMatchesAgent(content::RenderFrame* frame)
    : content::RenderFrameObserver(frame) {
  frame->GetAssociatedInterfaceRegistry()->AddInterface<mojom::PageMatches>(
      base::BindRepeating(&PageMatchesAgent::Bind, weak_factory_.GetWeakPtr()));
}

PageMatchesAgent::~PageMatchesAgent() = default;

void PageMatchesAgent::Bind(
    mojo::PendingAssociatedReceiver<mojom::PageMatches> receiver) {
  receivers_.Add(this, std::move(receiver));
}

void PageMatchesAgent::OnDestruct() {
  delete this;
}

void PageMatchesAgent::NextCount(const std::string& selector,
                                 int32_t count,
                                 NextCountCallback callback) {
  const blink::WebScriptSource source(
      blink::WebString::FromUtf16(NextCountScript(selector, count)));
  // Blink settles the callback with nothing when the document goes before
  // the promise does, and drops it when the frame goes; either way the
  // browser hears null. It holds only the answer, never this agent, which
  // goes with the frame.
  render_frame()->GetWebFrame()->RequestExecuteScript(
      kChromeInternalWorld, base::span_from_ref(source),
      blink::mojom::UserActivationOption::kDoNotActivate,
      blink::mojom::EvaluationTiming::kAsynchronous,
      blink::mojom::LoadEventBlockingOption::kDoNotBlock,
      base::BindOnce(
          [](NextCountCallback callback, std::optional<base::Value> result,
             base::TimeTicks) {
            std::move(callback).Run(result.has_value() ? CountFrom(*result)
                                                       : std::nullopt);
          },
          mojo::WrapCallbackWithDefaultInvokeIfNotRun(std::move(callback),
                                                      std::nullopt)),
      blink::BackForwardCacheAware::kAllow,
      blink::mojom::WantResultOption::kWantResult,
      blink::mojom::PromiseResultOption::kAwait, blink::WebString());
}

}  // namespace domicile
