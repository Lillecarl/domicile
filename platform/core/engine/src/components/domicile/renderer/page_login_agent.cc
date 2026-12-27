// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/renderer/page_login_agent.h"

#include <optional>
#include <utility>
#include <vector>

#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/time/time.h"
#include "base/values.h"
#include "components/domicile/browser/login_page.h"
#include "components/domicile/browser/page_matches.h"
#include "components/domicile/common/login_fields.h"
#include "components/domicile/renderer/shadow_tree_matches.h"
#include "content/public/renderer/render_frame.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "third_party/blink/public/common/associated_interfaces/associated_interface_registry.h"
#include "third_party/blink/public/mojom/forms/form_control_type.mojom-shared.h"
#include "third_party/blink/public/mojom/script/script_evaluation_params.mojom-shared.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/web/web_document.h"
#include "third_party/blink/public/web/web_element.h"
#include "third_party/blink/public/web/web_form_element.h"
#include "third_party/blink/public/web/web_input_element.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/public/web/web_script_execution_callback.h"
#include "third_party/blink/public/web/web_script_source.h"
#include "ui/gfx/geometry/rect.h"

namespace domicile {

namespace {

// The inputs of a frame's login form.
struct LoginInputs {
  std::optional<blink::WebInputElement> username;
  std::optional<blink::WebInputElement> password;
};

std::optional<LoginInputs> FindInputs(content::RenderFrame& frame) {
  const blink::WebDocument document = frame.GetWebFrame()->GetDocument();
  std::vector<blink::WebInputElement> inputs;
  std::vector<ShownField> fields;
  for (const blink::WebElement& element :
       MatchesInShadowTrees(document, blink::WebString::FromUtf8("input"))) {
    // Null for an element that is no HTML input, such as an SVG's.
    const auto input = element.DynamicTo<blink::WebInputElement>();
    // Focusable leaves out the hidden, which hold a page's other steps.
    if (input.IsNull() || !input.IsTextField() || !input.IsEnabled() ||
        input.IsReadOnly() || !input.IsFocusable()) {
      continue;
    }
    // A page's search box is no part of its login.
    if (input.FormControlType() ==
        blink::mojom::FormControlType::kInputSearch) {
      continue;
    }
    const gfx::Rect bounds = input.BoundsInWidget();
    if (bounds.IsEmpty()) {
      continue;
    }
    // The outermost form around it, across shadow trees: Form() stops at one.
    const blink::WebFormElement form = input.GetOwningFormForAutofill();
    inputs.push_back(input);
    fields.push_back({
        .x = bounds.x(),
        .y = bounds.y(),
        .form = form.IsNull() ? std::nullopt
                              : std::make_optional(form.GetDomNodeId()),
        .password = input.FormControlType() ==
                    blink::mojom::FormControlType::kInputPassword,
        .focused = document.FocusedElement() == input,
    });
  }
  const std::optional<LoginFields> login = FindLoginFields(fields);
  if (!login.has_value()) {
    return std::nullopt;
  }
  LoginInputs found_inputs;
  if (login->username.has_value()) {
    found_inputs.username = inputs[*login->username];
  }
  if (login->password.has_value()) {
    found_inputs.password = inputs[*login->password];
  }
  return found_inputs;
}

mojom::PageLoginValuesPtr ValuesFrom(const std::optional<base::Value>& result) {
  // A script that threw, or a document that went, answers with no value.
  if (!result.has_value() || !result->is_dict()) {
    return nullptr;
  }
  const std::string* username = result->GetDict().FindString("username");
  const std::string* password = result->GetDict().FindString("password");
  return username && password
             ? mojom::PageLoginValues::New(*username, *password)
             : nullptr;
}

}  // namespace

// static
void PageLoginAgent::Attach(content::RenderFrame* frame) {
  new PageLoginAgent(frame);
}

PageLoginAgent::PageLoginAgent(content::RenderFrame* frame)
    : content::RenderFrameObserver(frame) {
  frame->GetAssociatedInterfaceRegistry()->AddInterface<mojom::PageLogin>(
      base::BindRepeating(&PageLoginAgent::Bind, weak_factory_.GetWeakPtr()));
}

PageLoginAgent::~PageLoginAgent() = default;

void PageLoginAgent::Bind(
    mojo::PendingAssociatedReceiver<mojom::PageLogin> receiver) {
  receivers_.Add(this, std::move(receiver));
}

// The browser asked the document before this one, which may be another site's.
// A frame can show both, and a fill still on its way is dropped too.
void PageLoginAgent::DidCreateNewDocument() {
  receivers_.Clear();
}

void PageLoginAgent::OnDestruct() {
  delete this;
}

void PageLoginAgent::Find(FindCallback callback) {
  const std::optional<LoginInputs> inputs = FindInputs(*render_frame());
  std::move(callback).Run(inputs.has_value() ? mojom::PageLoginForm::New(
                                                   inputs->username.has_value(),
                                                   inputs->password.has_value())
                                             : nullptr);
}

void PageLoginAgent::Fill(const std::optional<std::string>& username,
                          const std::optional<std::string>& password,
                          FillCallback callback) {
  std::optional<LoginInputs> inputs = FindInputs(*render_frame());
  if (!inputs.has_value() ||
      (username.has_value() && !inputs->username.has_value()) ||
      (password.has_value() && !inputs->password.has_value())) {
    std::move(callback).Run(false);
    return;
  }
  // The page's handlers run as each is set, and may take this agent's frame
  // away, so nothing below reads the frame.
  if (username.has_value()) {
    inputs->username->SetAutofillValue(blink::WebString::FromUtf8(*username));
  }
  // Checked again: the username's handlers may have shown the password.
  if (password.has_value() &&
      inputs->password->FormControlType() ==
          blink::mojom::FormControlType::kInputPassword) {
    inputs->password->SetAutofillValue(blink::WebString::FromUtf8(*password));
  } else if (password.has_value()) {
    std::move(callback).Run(false);
    return;
  }
  std::move(callback).Run(true);
}

void PageLoginAgent::NextLogin(NextLoginCallback callback) {
  const blink::WebScriptSource source(
      blink::WebString::FromUtf16(NextLoginScript()));
  // As PageMatchesAgent::NextCount: Blink settles the callback with nothing
  // when the document goes first, and drops it when the frame does.
  render_frame()->GetWebFrame()->RequestExecuteScript(
      kChromeInternalWorld, base::span_from_ref(source),
      blink::mojom::UserActivationOption::kDoNotActivate,
      blink::mojom::EvaluationTiming::kAsynchronous,
      blink::mojom::LoadEventBlockingOption::kDoNotBlock,
      base::BindOnce(
          [](NextLoginCallback callback, std::optional<base::Value> result,
             base::TimeTicks) { std::move(callback).Run(ValuesFrom(result)); },
          mojo::WrapCallbackWithDefaultInvokeIfNotRun(std::move(callback),
                                                      nullptr)),
      blink::BackForwardCacheAware::kAllow,
      blink::mojom::WantResultOption::kWantResult,
      blink::mojom::PromiseResultOption::kAwait, blink::WebString());
}

}  // namespace domicile
