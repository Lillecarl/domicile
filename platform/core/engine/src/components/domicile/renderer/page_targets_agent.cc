// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/renderer/page_targets_agent.h"

#include <array>
#include <optional>
#include <utility>
#include <vector>

#include "base/containers/flat_set.h"
#include "base/functional/bind.h"
#include "components/domicile/renderer/shadow_tree_matches.h"
#include "content/public/renderer/render_frame.h"
#include "third_party/blink/public/common/associated_interfaces/associated_interface_registry.h"
#include "third_party/blink/public/platform/web_string.h"
#include "third_party/blink/public/web/web_document.h"
#include "third_party/blink/public/web/web_element.h"
#include "third_party/blink/public/web/web_frame_widget.h"
#include "third_party/blink/public/web/web_hit_test_result.h"
#include "third_party/blink/public/web/web_label_element.h"
#include "third_party/blink/public/web/web_local_frame.h"
#include "third_party/blink/public/web/web_node.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/gfx/geometry/size_f.h"

namespace domicile {

namespace {

// What takes a press: links, form controls, and what says it is one by a role,
// a press handler or a place in the Tab order.
constexpr char kTargets[] =
    "a[href],button,input:not([type=hidden i]),select,textarea,summary,label,"
    "audio[controls],video[controls],[onclick],"
    "[contenteditable]:not([contenteditable=false i]),"
    "[tabindex]:not([tabindex^='-']),"
    "[role=button i],[role=link i],[role=checkbox i],[role=radio i],"
    "[role=switch i],[role=tab i],[role=option i],[role=treeitem i],"
    "[role=menuitem i],[role=menuitemcheckbox i],[role=menuitemradio i],"
    "[role=combobox i],[role=textbox i],[role=searchbox i],[role=slider i],"
    "[role=spinbutton i]";

// The smallest side, in physical pixels, of a box someone could see. Pages
// hide a control from sight, but not from a screen reader, at one pixel.
constexpr int kSmallestSide = 3;

// Where a box is tried, as fractions of its size: the middle, as a person
// presses it, then nearer each corner, for a box with another target on its
// middle.
constexpr std::array<gfx::PointF, 5> kTries = {
    gfx::PointF(0.5f, 0.5f), gfx::PointF(0.2f, 0.2f), gfx::PointF(0.8f, 0.2f),
    gfx::PointF(0.2f, 0.8f), gfx::PointF(0.8f, 0.8f)};

// Where a press reaches an element, and the box it is in, both in the
// widget's physical pixels.
struct Press {
  gfx::PointF point;
  gfx::Rect box;
};

// The boxes of `element` that show, each clipped to what shows of it: one a
// line for a link that wraps.
std::vector<gfx::Rect> ShownBoxes(blink::WebElement& element) {
  // Not whether ARIA hides it: a page hides a second link to the same place
  // from a screen reader and still shows it.
  if (element.InteractionDisallowedReason(/*check_aria=*/false).has_value()) {
    return {};
  }
  const gfx::Rect shown = element.VisibleBoundsInWidget();
  std::vector<gfx::Rect> boxes = element.ClientRectsInWidget();
  // A link around nothing but floated or positioned children has no box of its
  // own.
  boxes.push_back(shown);
  for (gfx::Rect& box : boxes) {
    box.Intersect(shown);
  }
  std::erase_if(boxes, [](const gfx::Rect& box) {
    return box.width() < kSmallestSide || box.height() < kSmallestSide;
  });
  return boxes;
}

// Whether `match` is a label for a control that shows: the control is the
// target then, not both.
bool LabelsAShownControl(const blink::WebElement& match) {
  blink::WebLabelElement label = match.DynamicTo<blink::WebLabelElement>();
  if (label.IsNull()) {
    return false;
  }
  blink::WebElement control = label.CorrespondingControl();
  return !control.IsNull() && !ShownBoxes(control).empty();
}

// The matches that can be a target, and their ids, which tell whose a point is.
struct Candidates {
  std::vector<blink::WebElement> elements;
  base::flat_set<int> ids;
};

Candidates CandidatesIn(const blink::WebDocument& document) {
  Candidates candidates;
  candidates.elements =
      MatchesInShadowTrees(document, blink::WebString::FromUtf8(kTargets));
  std::erase_if(candidates.elements, &LabelsAShownControl);
  std::vector<int> ids;
  ids.reserve(candidates.elements.size());
  for (const blink::WebElement& element : candidates.elements) {
    ids.push_back(element.GetDomNodeId());
  }
  candidates.ids = base::flat_set<int>(std::move(ids));
  return candidates;
}

// The innermost candidate that holds `node`, by its id, or nothing.
std::optional<int> HolderOf(blink::WebNode node,
                            const base::flat_set<int>& candidates) {
  for (; !node.IsNull(); node = node.ParentInFlatTree()) {
    const int id = node.GetDomNodeId();
    if (candidates.contains(id)) {
      return id;
    }
  }
  return std::nullopt;
}

// Where a press reaches `element` rather than what covers it or a candidate
// inside it, or nothing when none does.
std::optional<Press> PressOn(blink::WebFrameWidget& widget,
                             blink::WebElement& element,
                             const base::flat_set<int>& candidates) {
  const int id = element.GetDomNodeId();
  for (const gfx::Rect& box : ShownBoxes(element)) {
    for (const gfx::PointF& at : kTries) {
      const gfx::PointF point(box.x() + box.width() * at.x(),
                              box.y() + box.height() * at.y());
      if (HolderOf(widget.HitTestResultAt(point).GetNode(), candidates) == id) {
        return Press{point, box};
      }
    }
  }
  return std::nullopt;
}

}  // namespace

// static
void PageTargetsAgent::Attach(content::RenderFrame* frame) {
  new PageTargetsAgent(frame);
}

PageTargetsAgent::PageTargetsAgent(content::RenderFrame* frame)
    : content::RenderFrameObserver(frame) {
  frame->GetAssociatedInterfaceRegistry()->AddInterface<mojom::PageTargets>(
      base::BindRepeating(&PageTargetsAgent::Bind, weak_factory_.GetWeakPtr()));
}

PageTargetsAgent::~PageTargetsAgent() = default;

void PageTargetsAgent::Bind(
    mojo::PendingAssociatedReceiver<mojom::PageTargets> receiver) {
  receivers_.Add(this, std::move(receiver));
}

void PageTargetsAgent::OnDestruct() {
  delete this;
}

void PageTargetsAgent::List(ListCallback callback) {
  blink::WebLocalFrame* frame = render_frame()->GetWebFrame();
  // A frame's own widget, or that of the frame it is drawn in.
  blink::WebFrameWidget* widget = frame->LocalRoot()->FrameWidget();
  std::vector<mojom::PageTargetPtr> targets;
  if (widget != nullptr) {
    Candidates candidates = CandidatesIn(frame->GetDocument());
    for (blink::WebElement& element : candidates.elements) {
      const std::optional<Press> press =
          PressOn(*widget, element, candidates.ids);
      if (press.has_value()) {
        targets.push_back(mojom::PageTarget::New(
            element.GetDomNodeId(),
            widget->BlinkSpaceToDIPs(gfx::RectF(press->box)),
            element.IsLink()));
      }
    }
  }
  std::move(callback).Run(std::move(targets));
}

void PageTargetsAgent::PointOn(int32_t node, PointOnCallback callback) {
  blink::WebLocalFrame* frame = render_frame()->GetWebFrame();
  blink::WebFrameWidget* widget = frame->LocalRoot()->FrameWidget();
  std::optional<gfx::PointF> point;
  if (widget != nullptr) {
    // Read again whole, as List reads it: an id alone would name any node in
    // the process, another frame's too.
    Candidates candidates = CandidatesIn(frame->GetDocument());
    for (blink::WebElement& element : candidates.elements) {
      if (element.GetDomNodeId() == node) {
        const std::optional<Press> press =
            PressOn(*widget, element, candidates.ids);
        if (press.has_value()) {
          point =
              widget->BlinkSpaceToDIPs(gfx::RectF(press->point, gfx::SizeF()))
                  .origin();
        }
        break;
      }
    }
  }
  std::move(callback).Run(point);
}

}  // namespace domicile
