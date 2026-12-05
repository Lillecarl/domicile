// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/desk_tabs.h"

#include <algorithm>
#include <array>
#include <iterator>
#include <string_view>

#include "base/check.h"
#include "base/check_op.h"
#include "base/strings/pattern.h"

namespace domicile {
namespace {

constexpr auto kRefused = std::to_array<const char*>({
    "tabs.move",
    "tabs.discard",
    "tabs.duplicate",
    "tabs.createSplit",
    "tabs.unsplit",
    // Chrome's reads the tab's ChromeTranslateClient, which no desk tab has,
    // and crashes the browser. One would also offer translations in a bubble
    // on a browser window, which a desk has not.
    "tabs.detectLanguage",
    // A desk orders nothing: the shell places windows.
    "tabGroups.move",
});

// tabGroups.Color, in the order Chrome picks a new group's.
constexpr auto kGroupColors = std::to_array<const char*>({
    "grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan",
    "orange",
});

// Whether `asked` allows `is`; an absent filter allows anything.
bool Allows(const std::optional<bool>& asked, bool is) {
  return !asked.has_value() || *asked == is;
}

}  // namespace

base::span<const char* const> RefusedOnDesk() {
  return kRefused;
}

bool IsRefusedOnDesk(std::string_view function_name) {
  return std::ranges::any_of(kRefused, [function_name](const char* refused) {
    return function_name == refused;
  });
}

std::optional<double> DeskZoomFactor(double asked,
                                     double default_factor,
                                     double minimum,
                                     double maximum) {
  if (asked <= 0) {
    return default_factor;
  }
  return asked >= minimum && asked <= maximum ? std::optional(asked)
                                              : std::nullopt;
}

bool DeskTakesZoomSettings(std::string_view mode, std::string_view scope) {
  return scope != "per-origin" || mode.empty() || mode == "automatic";
}

bool TakesActiveOnFocus(std::string_view scheme) {
  return scheme != "chrome-extension";
}

bool DeskOpensWindow(const DeskWindowCreate& create) {
  return (create.type == "popup" || create.type == "panel") &&
         create.urls == 1 && !create.tab_id && !create.incognito &&
         !create.set_self_as_opener &&
         (create.state.empty() || create.state == "normal");
}

DeskTabs::DeskTabs() = default;
DeskTabs::~DeskTabs() = default;

void DeskTabs::Add(int tab_id) {
  CHECK(!std::ranges::contains(created_, tab_id));
  created_.push_back(tab_id);
  focused_.insert(focused_.begin(), tab_id);
}

void DeskTabs::Remove(int tab_id) {
  CHECK_EQ(std::erase(created_, tab_id), 1u);
  CHECK_EQ(std::erase(focused_, tab_id), 1u);
}

void DeskTabs::Focus(int tab_id) {
  CHECK_EQ(std::erase(focused_, tab_id), 1u);
  focused_.push_back(tab_id);
}

std::optional<int> DeskTabs::Active() const {
  return focused_.empty() ? std::nullopt : std::optional(focused_.back());
}

int DeskTabs::IndexOf(int tab_id) const {
  const auto found = std::ranges::find(created_, tab_id);
  CHECK(found != created_.end());
  return static_cast<int>(std::distance(created_.begin(), found));
}

DeskTabQuery::DeskTabQuery() = default;
DeskTabQuery::DeskTabQuery(const DeskTabQuery&) = default;
DeskTabQuery& DeskTabQuery::operator=(const DeskTabQuery&) = default;
DeskTabQuery::~DeskTabQuery() = default;

bool DeskTabMatches(const DeskTabQuery& query, const DeskTabFacts& tab) {
  const bool window_matches =
      !query.window_id.has_value() ||
      (*query.window_id == kCurrentWindowId
           ? tab.in_current_window
           : *query.window_id < 0 || *query.window_id == tab.window_id);
  return window_matches && Allows(query.active, tab.active) &&
         Allows(query.highlighted, tab.active) &&
         Allows(query.current_window, tab.in_current_window) &&
         Allows(query.last_focused_window, tab.in_last_focused_window) &&
         Allows(query.pinned, false) && Allows(query.audible, tab.audible) &&
         Allows(query.muted, tab.muted) && Allows(query.discarded, false) &&
         Allows(query.frozen, false) && Allows(query.auto_discardable, true) &&
         (!query.index.has_value() || *query.index == tab.index) &&
         (!query.group_id.has_value() || *query.group_id == tab.group_id) &&
         (!query.split_view_id.has_value() || *query.split_view_id == -1) &&
         (!query.status.has_value() || *query.status == tab.status) &&
         (!query.window_type.has_value() ||
          *query.window_type == tab.window_type);
}

DeskTabGroups::DeskTabGroups() = default;
DeskTabGroups::~DeskTabGroups() = default;

std::vector<int> DeskTabGroups::Create(int group_id,
                                       const std::vector<int>& tab_ids) {
  CHECK(Find(group_id) == nullptr);
  CHECK(!tab_ids.empty());
  const char* color = kGroupColors.front();
  size_t fewest = groups_.size() + 1;
  for (const char* candidate : kGroupColors) {
    const size_t uses = static_cast<size_t>(
        std::ranges::count(groups_, std::string_view(candidate),
                           &DeskTabGroup::color));
    if (uses < fewest) {
      fewest = uses;
      color = candidate;
    }
  }
  groups_.push_back(DeskTabGroup{.id = group_id, .color = color});
  return Add(group_id, tab_ids);
}

std::vector<int> DeskTabGroups::Add(int group_id,
                                    const std::vector<int>& tab_ids) {
  CHECK(Find(group_id) != nullptr);
  std::vector<int> emptied;
  for (int tab_id : tab_ids) {
    if (GroupOf(tab_id) != group_id) {
      Leave(tab_id, emptied);
      group_of_[tab_id] = group_id;
      joined_.push_back(tab_id);
    }
  }
  return emptied;
}

std::vector<int> DeskTabGroups::Remove(const std::vector<int>& tab_ids) {
  std::vector<int> emptied;
  for (int tab_id : tab_ids) {
    Leave(tab_id, emptied);
  }
  return emptied;
}

void DeskTabGroups::Leave(int tab_id, std::vector<int>& emptied) {
  const auto found = group_of_.find(tab_id);
  if (found == group_of_.end()) {
    return;
  }
  const int group_id = found->second;
  group_of_.erase(found);
  std::erase(joined_, tab_id);
  if (TabsIn(group_id).empty()) {
    std::erase_if(groups_, [group_id](const DeskTabGroup& group) {
      return group.id == group_id;
    });
    emptied.push_back(group_id);
  }
}

int DeskTabGroups::GroupOf(int tab_id) const {
  const auto found = group_of_.find(tab_id);
  return found == group_of_.end() ? kNoGroup : found->second;
}

std::vector<int> DeskTabGroups::TabsIn(int group_id) const {
  std::vector<int> tabs;
  std::ranges::copy_if(joined_, std::back_inserter(tabs),
                       [this, group_id](int tab_id) {
                         return GroupOf(tab_id) == group_id;
                       });
  return tabs;
}

DeskTabGroup* DeskTabGroups::Find(int group_id) {
  const auto found = std::ranges::find(groups_, group_id, &DeskTabGroup::id);
  return found == groups_.end() ? nullptr : &*found;
}

const DeskTabGroup* DeskTabGroups::Find(int group_id) const {
  const auto found = std::ranges::find(groups_, group_id, &DeskTabGroup::id);
  return found == groups_.end() ? nullptr : &*found;
}

DeskTabGroupQuery::DeskTabGroupQuery() = default;
DeskTabGroupQuery::DeskTabGroupQuery(const DeskTabGroupQuery&) = default;
DeskTabGroupQuery& DeskTabGroupQuery::operator=(const DeskTabGroupQuery&) =
    default;
DeskTabGroupQuery::~DeskTabGroupQuery() = default;

bool DeskTabGroupMatches(const DeskTabGroupQuery& query,
                         const DeskTabGroup& group) {
  return Allows(query.collapsed, group.collapsed) &&
         Allows(query.shared, false) &&
         (!query.color.has_value() || *query.color == group.color) &&
         (!query.title.has_value() ||
          base::MatchPattern(group.title, *query.title));
}

}  // namespace domicile
