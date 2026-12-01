// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/extensions/domicile_desk_hooks.h"

#include "base/check.h"
#include "base/functional/callback.h"
#include "chrome/browser/extensions/extension_tab_util.h"
#include "content/public/browser/web_contents.h"

namespace extensions::domicile_desk {
namespace {

Desk* g_desk = nullptr;

}  // namespace

void Install(Desk& desk) {
  CHECK(!g_desk);
  g_desk = &desk;
}

WindowController* WindowFor(content::BrowserContext* context) {
  return g_desk ? g_desk->WindowFor(context) : nullptr;
}

WindowController* CurrentWindowFor(content::BrowserContext* context,
                                   bool include_private) {
  return g_desk ? g_desk->CurrentWindowFor(context, include_private) : nullptr;
}

bool FindTab(int tab_id,
             content::BrowserContext* context,
             WindowController** window,
             content::WebContents** contents,
             int* index) {
  return g_desk && g_desk->FindTab(tab_id, context, window, contents, index);
}

void AmendTab(content::WebContents& contents, api::tabs::Tab& tab) {
  if (g_desk) {
    g_desk->AmendTab(contents, tab);
  }
}

bool IsTab(content::WebContents& contents) {
  return WindowFor(contents.GetBrowserContext()) == nullptr ||
         IsDeskTab(contents);
}

bool IsDeskTab(content::WebContents& contents) {
  content::BrowserContext* context = contents.GetBrowserContext();
  content::WebContents* found = nullptr;
  return WindowFor(context) != nullptr &&
         FindTab(ExtensionTabUtil::GetTabId(&contents), context,
                 /*window=*/nullptr, &found, /*index=*/nullptr) &&
         found == &contents;
}

void ForEachTab(
    const base::RepeatingCallback<void(content::WebContents*)>& callback) {
  if (g_desk) {
    g_desk->ForEachTab(callback);
  }
}

}  // namespace extensions::domicile_desk
