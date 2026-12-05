// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "third_party/blink/renderer/core/html/domicile/domicile_context_menu_event.h"

#include <optional>
#include <utility>

#include "components/domicile/common/web_view_names.h"
#include "third_party/blink/renderer/core/event_interface_names.h"
#include "third_party/blink/renderer/core/html/domicile/html_web_view_element.h"
#include "third_party/blink/renderer/platform/bindings/exception_state.h"

namespace blink {

namespace {

using domicile::mojom::blink::WebViewContextMenuAction;
using domicile::mojom::blink::WebViewMediaType;

}  // namespace

// Bubbles, like the element's other events. Not cancelable: there is no
// browser menu to prevent.
DomicileContextMenuEvent::DomicileContextMenuEvent(
    const AtomicString& type,
    domicile::mojom::blink::WebViewContextMenuPtr menu,
    HTMLWebViewElement& owner)
    : Event(type, Bubbles::kYes, Cancelable::kNo),
      menu_(std::move(menu)),
      owner_(&owner) {}

DomicileContextMenuEvent::~DomicileContextMenuEvent() = default;

String DomicileContextMenuEvent::linkUrl() const {
  return menu_->link_url.IsEmpty() ? String("") : menu_->link_url.GetString();
}

String DomicileContextMenuEvent::srcUrl() const {
  return menu_->src_url.IsEmpty() ? String("") : menu_->src_url.GetString();
}

String DomicileContextMenuEvent::mediaType() const {
  return domicile::WebViewMediaTypeName(menu_->media_type);
}

void DomicileContextMenuEvent::run(const String& action,
                                   ExceptionState& exception_state) {
  const std::optional<WebViewContextMenuAction> named =
      domicile::WebViewContextMenuActionNamed<WebViewContextMenuAction>(
          action.Utf8());
  if (!named.has_value()) {
    exception_state.ThrowTypeError("That is not a context menu action.");
    return;
  }
  if (!Offers(*named)) {
    exception_state.ThrowDOMException(
        DOMExceptionCode::kNotSupportedError,
        "This context menu does not offer that action.");
    return;
  }
  owner_->RunContextMenuAction(*this, *named, exception_state);
}

void DomicileContextMenuEvent::replaceMisspelling(
    const String& word,
    ExceptionState& exception_state) {
  if (menu_->misspelled_word.empty()) {
    exception_state.ThrowDOMException(
        DOMExceptionCode::kNotSupportedError,
        "This context menu is not over a misspelled word.");
    return;
  }
  owner_->ReplaceMisspelling(*this, word, exception_state);
}

void DomicileContextMenuEvent::runExtensionItem(
    int32_t item,
    ExceptionState& exception_state) {
  owner_->RunContextMenuExtensionItem(*this, item, exception_state);
}

bool DomicileContextMenuEvent::Offers(WebViewContextMenuAction action) const {
  const bool has_pixels = (menu_->media_type == WebViewMediaType::kImage ||
                           menu_->media_type == WebViewMediaType::kCanvas) &&
                          menu_->has_image_contents;
  const bool has_source = (menu_->media_type == WebViewMediaType::kImage ||
                           menu_->media_type == WebViewMediaType::kVideo ||
                           menu_->media_type == WebViewMediaType::kAudio) &&
                          menu_->src_url.IsValid();
  switch (action) {
    case WebViewContextMenuAction::kUndo:
    case WebViewContextMenuAction::kRedo:
    case WebViewContextMenuAction::kCut:
    case WebViewContextMenuAction::kCopy:
    case WebViewContextMenuAction::kPaste:
    case WebViewContextMenuAction::kPasteAndMatchStyle:
    case WebViewContextMenuAction::kDelete:
    case WebViewContextMenuAction::kSelectAll:
    case WebViewContextMenuAction::kInspect:
      return true;
    case WebViewContextMenuAction::kCopyLinkAddress:
    case WebViewContextMenuAction::kSaveLinkAs:
      return menu_->link_url.IsValid();
    case WebViewContextMenuAction::kCopyImage:
      return has_pixels;
    case WebViewContextMenuAction::kCopyMediaAddress:
      return has_source;
    case WebViewContextMenuAction::kSaveMediaAs:
      return has_pixels || has_source;
    case WebViewContextMenuAction::kPictureInPicture:
      return menu_->can_picture_in_picture;
    case WebViewContextMenuAction::kAddToDictionary:
      return !menu_->misspelled_word.empty();
  }
}

const AtomicString& DomicileContextMenuEvent::InterfaceName() const {
  return event_interface_names::kDomicileContextMenuEvent;
}

void DomicileContextMenuEvent::Trace(Visitor* visitor) const {
  visitor->Trace(owner_);
  Event::Trace(visitor);
}

}  // namespace blink
